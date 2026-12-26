// 演示账本：没有真实 ledger.json 时用来看界面（不是真实数据）
window.ZF_DEMO = {
  schema: 'zhangfang-ledger',
  version: 1,
  generatedAt: '2026-12-25T20:30:00+08:00',
  student: { name: '弟弟', stage: 'senior_high' },
  questions: [
    { id: 'd01', shortId: 'Ab3xY9', seqNo: 1042, subject: '物理', subjectKey: 'physics', tags: ['电磁感应', '楞次定律'], cause: 'concept', causeGroup: 'not_know', wrongStep: '感应电流方向判断反了', status: 'reviewing', mastery: 0.42, difficulty: 4, score: 6, needsReview: false, reviewReason: null, source: '扫描王-2026-12-21', createdAt: '2026-12-21T21:10:00+08:00', masteredAt: null, practiceCount: 3, correctCount: 1 },
    { id: 'd02', shortId: 'Kd7mQ2', seqNo: 1043, subject: '物理', subjectKey: 'physics', tags: ['电磁感应'], cause: 'concept', causeGroup: 'not_know', wrongStep: '磁通量变化量算错', status: 'reviewing', mastery: 0.38, difficulty: 3, score: 6, needsReview: false, reviewReason: null, source: '扫描王-2026-12-21', createdAt: '2026-12-21T21:14:00+08:00', masteredAt: null, practiceCount: 2, correctCount: 0 },
    { id: 'd03', shortId: 'Pw4nR8', seqNo: 1044, subject: '物理', subjectKey: 'physics', tags: ['电磁感应'], cause: 'concept', causeGroup: 'not_know', wrongStep: null, status: 'new', mastery: null, difficulty: 4, score: 10, needsReview: false, reviewReason: null, source: '扫描王-2026-12-22', createdAt: '2026-12-22T20:02:00+08:00', masteredAt: null, practiceCount: 0, correctCount: 0 },
    { id: 'd04', shortId: 'Zt6vL3', seqNo: 1045, subject: '物理', subjectKey: 'physics', tags: ['电磁感应'], cause: 'reading', causeGroup: 'unstable', wrongStep: '漏看‘光滑’条件', status: 'reviewing', mastery: 0.55, difficulty: 3, score: 6, needsReview: false, reviewReason: null, source: '扫描王-2026-12-23', createdAt: '2026-12-23T21:30:00+08:00', masteredAt: null, practiceCount: 2, correctCount: 1 },
    { id: 'd05', shortId: 'Hm9cS5', seqNo: 1046, subject: '物理', subjectKey: 'physics', tags: ['电磁感应'], cause: 'reading', causeGroup: 'unstable', wrongStep: '把‘匀速’看成‘加速’', status: 'mastered', mastery: 0.82, difficulty: 3, score: 6, needsReview: false, reviewReason: null, source: '扫描王-2026-12-24', createdAt: '2026-12-24T20:15:00+08:00', masteredAt: '2026-12-25T19:40:00+08:00', practiceCount: 4, correctCount: 3 },
    { id: 'd06', shortId: 'Bv2xN7', seqNo: 1047, subject: '化学', subjectKey: 'chemistry', tags: ['化学平衡'], cause: 'concept', causeGroup: 'not_know', wrongStep: '平衡移动方向判断错', status: 'reviewing', mastery: 0.45, difficulty: 3, score: 4, needsReview: false, reviewReason: null, source: '扫描王-2026-12-22', createdAt: '2026-12-22T20:20:00+08:00', masteredAt: null, practiceCount: 2, correctCount: 1 },
    { id: 'd07', shortId: 'Qj8kD1', seqNo: 1048, subject: '化学', subjectKey: 'chemistry', tags: ['化学平衡'], cause: 'method', causeGroup: 'not_know', wrongStep: '不会用三段式', status: 'reviewing', mastery: 0.5, difficulty: 4, score: 6, needsReview: false, reviewReason: null, source: '扫描王-2026-12-23', createdAt: '2026-12-23T20:40:00+08:00', masteredAt: null, practiceCount: 2, correctCount: 1 },
    { id: 'd08', shortId: 'Wr5tF6', seqNo: 1049, subject: '化学', subjectKey: 'chemistry', tags: ['化学平衡'], cause: 'calc', causeGroup: 'unstable', wrongStep: '浓度单位漏换算', status: 'new', mastery: null, difficulty: 3, score: 4, needsReview: false, reviewReason: null, source: '扫描王-2026-12-24', createdAt: '2026-12-24T20:35:00+08:00', masteredAt: null, practiceCount: 0, correctCount: 0 },
    { id: 'd09', shortId: 'Nx3gH4', seqNo: 1050, subject: '数学', subjectKey: 'math', tags: ['数列'], cause: 'method', causeGroup: 'not_know', wrongStep: '没想到裂项相消', status: 'reviewing', mastery: 0.48, difficulty: 4, score: 12, needsReview: false, reviewReason: null, source: '扫描王-2026-12-22', createdAt: '2026-12-22T21:05:00+08:00', masteredAt: null, practiceCount: 3, correctCount: 1 },
    { id: 'd10', shortId: 'Cy7uJ9', seqNo: 1051, subject: '数学', subjectKey: 'math', tags: ['数列'], cause: 'calc', causeGroup: 'unstable', wrongStep: '错位相减符号出错', status: 'mastered', mastery: 0.78, difficulty: 3, score: 12, needsReview: false, reviewReason: null, source: '扫描王-2026-12-23', createdAt: '2026-12-23T21:10:00+08:00', masteredAt: '2026-12-25T19:42:00+08:00', practiceCount: 4, correctCount: 3 },
    { id: 'd11', shortId: 'Vb6nM2', seqNo: 1052, subject: '数学', subjectKey: 'math', tags: ['数列'], cause: 'calc', causeGroup: 'unstable', wrongStep: null, status: 'new', mastery: null, difficulty: 3, score: 12, needsReview: false, reviewReason: null, source: '扫描王-2026-12-25', createdAt: '2026-12-25T19:05:00+08:00', masteredAt: null, practiceCount: 0, correctCount: 0 },
    { id: 'd12', shortId: 'Fx9sA3', seqNo: 1053, subject: '生物', subjectKey: 'biology', tags: ['细胞呼吸'], cause: 'memory', causeGroup: 'not_know', wrongStep: '有氧呼吸三个阶段场所记混', status: 'reviewing', mastery: 0.4, difficulty: 2, score: 4, needsReview: false, reviewReason: null, source: '扫描王-2026-12-23', createdAt: '2026-12-23T20:55:00+08:00', masteredAt: null, practiceCount: 2, correctCount: 0 },
    { id: 'd13', shortId: 'Lk2pE7', seqNo: 1054, subject: '生物', subjectKey: 'biology', tags: ['细胞呼吸'], cause: 'memory', causeGroup: 'not_know', wrongStep: null, status: 'new', mastery: null, difficulty: 2, score: 4, needsReview: false, reviewReason: null, source: '扫描王-2026-12-24', createdAt: '2026-12-24T21:20:00+08:00', masteredAt: null, practiceCount: 0, correctCount: 0 },
    { id: 'd14', shortId: 'Td8wQ5', seqNo: 1055, subject: '英语', subjectKey: 'english', tags: ['定语从句'], cause: 'reading', causeGroup: 'unstable', wrongStep: '没看出先行词在从句中作宾语', status: 'reviewing', mastery: 0.6, difficulty: 2, score: 2.5, needsReview: false, reviewReason: null, source: '扫描王-2026-12-25', createdAt: '2026-12-25T19:12:00+08:00', masteredAt: null, practiceCount: 1, correctCount: 1 },
    { id: 'd15', shortId: 'Gz4rY8', seqNo: 1056, subject: '物理', subjectKey: 'physics', tags: ['电路', '实验题'], cause: 'reading', causeGroup: 'unstable', wrongStep: null, status: 'new', mastery: null, difficulty: 4, score: 8, needsReview: true, reviewReason: '答案不一致：解析与标准答案可能冲突', source: '扫描王-2026-12-25', createdAt: '2026-12-25T19:20:00+08:00', masteredAt: null, practiceCount: 0, correctCount: 0 },
    { id: 'd16', shortId: 'Mj5hC1', seqNo: 1057, subject: '物理', subjectKey: 'physics', tags: ['电磁感应'], cause: 'reading', causeGroup: 'unstable', wrongStep: null, status: 'new', mastery: null, difficulty: 4, score: 8, needsReview: true, reviewReason: '低置信（0.48），建议人工确认', source: '扫描王-2026-12-25', createdAt: '2026-12-25T19:24:00+08:00', masteredAt: null, practiceCount: 0, correctCount: 0 }
  ],
  weakPoints: [
    { tag: '电磁感应', subject: '物理', potential: 4.92, n: 6, nWindow: 6, mastery: 0.47, F: 7, W: 1.05, I: 0.86, causeBreakdown: { concept: 3, reading: 3 }, relapseRate: 0.2, relapseN: 1, correctN: 5, evidence: '电磁感应：近30天新增6题、复发1次（F=7）；错因以概念不懂为主（3题）；分值权重1.05，可改进性0.86' },
    { tag: '化学平衡', subject: '化学', potential: 3.6, n: 5, nWindow: 5, mastery: 0.42, F: 5, W: 1.0, I: 0.88, causeBreakdown: { concept: 2, method: 2, calc: 1 }, relapseRate: null, relapseN: 0, correctN: 3, evidence: '化学平衡：近30天新增5题、复发0次（F=5）；错因以概念不懂为主（2题）；分值权重1.00，可改进性0.88' },
    { tag: '数列', subject: '数学', potential: 2.94, n: 5, nWindow: 4, mastery: 0.52, F: 4, W: 1.2, I: 0.82, causeBreakdown: { method: 2, calc: 3 }, relapseRate: 0.33, relapseN: 1, correctN: 3, evidence: '数列：近30天新增4题、复发0次（F=4）；错因以计算失误为主（3题）；分值权重1.20，可改进性0.82' },
    { tag: '细胞呼吸', subject: '生物', potential: 1.92, n: 5, nWindow: 4, mastery: 0.45, F: 4, W: 0.8, I: 0.8, causeBreakdown: { memory: 4, reading: 1 }, relapseRate: null, relapseN: 0, correctN: 2, evidence: '细胞呼吸：近30天新增4题、复发0次（F=4）；错因以记忆混淆为主（4题）；分值权重0.80，可改进性0.80' }
  ],
  weekly: {
    week: '2026-W52',
    range: ['2026-12-21', '2026-12-27'],
    added: 12,
    graduated: 3,
    relapsed: 2,
    causeShift: [
      { cause: 'reading', label: '审题漏条件', thisWeek: 3, lastWeek: 1 },
      { cause: 'concept', label: '概念不懂', thisWeek: 5, lastWeek: 2 },
      { cause: 'calc', label: '计算失误', thisWeek: 2, lastWeek: 1 },
      { cause: 'method', label: '方法不会', thisWeek: 2, lastWeek: 0 }
    ],
    top3: [
      { tag: '电磁感应', subject: '物理', potential: 4.92, evidence: '电磁感应：近30天新增6题、复发1次（F=7）；错因以概念不懂为主（3题）' },
      { tag: '化学平衡', subject: '化学', potential: 3.6, evidence: '化学平衡：近30天新增5题、复发0次（F=5）；错因以概念不懂为主（2题）' },
      { tag: '数列', subject: '数学', potential: 2.94, evidence: '数列：近30天新增4题、复发0次（F=4）；错因以计算失误为主（3题）' }
    ]
  }
};
