import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from zhangfang.llm_client import LlmClient, LlmError, LlmHttpError, extract_json_object


class _Handler(BaseHTTPRequestHandler):
    router = None
    payloads = []

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        type(self).payloads.append(payload)
        status, body = type(self).router(payload)
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *args):
        pass


def _completion(content: str):
    return {"choices": [{"message": {"content": content}}]}


class ExtractJsonTest(unittest.TestCase):
    def test_plain_and_fenced(self):
        self.assertEqual(extract_json_object('{"cause":"calc"}'), {"cause": "calc"})
        self.assertEqual(extract_json_object('```json\n{"cause":"calc"}\n```'), {"cause": "calc"})
        self.assertEqual(extract_json_object('好的：{"cause":"calc"} 以上'), {"cause": "calc"})

    def test_invalid(self):
        with self.assertRaises(LlmError):
            extract_json_object("not json")
        with self.assertRaises(LlmError):
            extract_json_object("[1, 2, 3]")


class LlmClientTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_address[1]}/v1"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        _Handler.payloads = []
        self.client = LlmClient(self.base_url, "test-key", "deepseek-flash", timeout=5)

    def test_complete_json(self):
        _Handler.router = lambda payload: (200, _completion('{"cause":"reading","confidence":0.8}'))
        result = self.client.complete_json("system", "user")
        self.assertEqual(result["cause"], "reading")
        sent = _Handler.payloads[0]
        self.assertEqual(sent["model"], "deepseek-flash")
        self.assertEqual(sent["response_format"], {"type": "json_object"})
        self.assertEqual(sent["messages"][0]["role"], "system")

    def test_retry_without_response_format(self):
        def router(payload):
            if "response_format" in payload:
                return 400, {"error": {"message": "response_format is not supported"}}
            return 200, _completion('{"cause":"method"}')

        _Handler.router = router
        result = self.client.complete_json("system", "user")
        self.assertEqual(result["cause"], "method")
        self.assertEqual(len(_Handler.payloads), 2)
        self.assertNotIn("response_format", _Handler.payloads[1])

    def test_http_error(self):
        _Handler.router = lambda payload: (401, {"error": {"message": "Invalid key"}})
        with self.assertRaises(LlmHttpError) as ctx:
            self.client.complete_json("system", "user")
        self.assertEqual(ctx.exception.status, 401)

    def test_connection_error(self):
        client = LlmClient("http://127.0.0.1:1/v1", "k", "m", timeout=1)
        with self.assertRaises(LlmError):
            client.complete_json("system", "user")


if __name__ == "__main__":
    unittest.main()
