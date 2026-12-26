// 生成品牌/防伪文件 ui/assets/brand.json：
//   logoSha256  = logo.jpg 的 SHA-256（页面会重新计算并比对，换了 logo 就对不上）
//   fingerprint = sha256("糖果城的小母牛|错题账房|<logoSha256>|v1") 的前 12 位十六进制
// 改了 logo 或品牌名后运行：npm run brand
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRAND_ID = '糖果城的小母牛';
const APP_NAME = '错题账房';
const BRAND_VERSION = 'v1';

const logoPath = path.join(ROOT, 'ui', 'assets', 'logo.jpg');
const logo = fs.readFileSync(logoPath);
const logoSha256 = crypto.createHash('sha256').update(logo).digest('hex');
const raw = crypto
  .createHash('sha256')
  .update(`${BRAND_ID}|${APP_NAME}|${logoSha256}|${BRAND_VERSION}`)
  .digest('hex')
  .toUpperCase();
const fingerprint = `ZF-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;

const brand = {
  brandId: BRAND_ID,
  appName: APP_NAME,
  brandVersion: BRAND_VERSION,
  logo: 'assets/logo.jpg',
  logoSha256,
  fingerprint,
  sealText: '正版标识',
};

fs.writeFileSync(
  path.join(ROOT, 'ui', 'assets', 'brand.json'),
  JSON.stringify(brand, null, 2) + '\n',
  'utf8'
);
console.log(`brand.json 已生成：${fingerprint}（logo sha256 ${logoSha256.slice(0, 12)}…）`);
