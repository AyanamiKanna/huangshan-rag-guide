const STOPWORDS = new Set([
  '的', '了', '是', '在', '我', '有', '和', '就', '不', '人', '都', '一', '上', '也', '很',
  '到', '说', '要', '去', '你', '会', '着', '看', '好', '这', '那', '吗', '呢', '吧', '啊',
  '把', '被', '让', '给', '对', '与', '及', '或', '而', '但', '如果', '因为', '所以', '可以',
  '什么', '怎么', '如何', '哪里', '哪个', '哪些', '多少', '几点', '请问', '一下', '帮我', '我们',
  '需要', '想', '请', '还', '又', '再', '更', '最', '比较', '非常', '一个', '这个', '那个', '这些',
  '那些', '是否', '能否', '有没有', '以及', '关于', '进行', '通过', '按照', '根据', '作为'
]);

const CJK_RUN = /[\u4e00-\u9fff]+/g;
const WORD_RUN = /[a-z0-9]+/g;

export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\u3000\s]+/g, ' ')
    .replace(/[，。！？；：、“”‘’（）《》【】·—…,.!?;:'"()\[\]{}<>/\\|~`@#$%^&*+=_-]/g, ' ')
    .trim();
}

export function tokenize(text) {
  const normalized = normalizeText(text);
  const tokens = [];

  for (const run of normalized.match(CJK_RUN) || []) {
    for (let i = 0; i < run.length; i += 1) {
      const char = run[i];
      if (!STOPWORDS.has(char)) tokens.push(char);
      if (i < run.length - 1) {
        const bigram = run.slice(i, i + 2);
        if (!STOPWORDS.has(bigram)) tokens.push(bigram);
      }
    }
  }

  for (const word of normalized.match(WORD_RUN) || []) {
    if (word.length > 1 || /\d/.test(word)) tokens.push(word);
  }

  return tokens;
}

export function tokenizeForEmbedding(text) {
  const normalized = normalizeText(text);
  const tokens = [];
  for (const run of normalized.match(CJK_RUN) || []) {
    for (let i = 0; i < run.length; i += 1) {
      tokens.push(run[i]);
      if (i + 1 < run.length) tokens.push(run.slice(i, i + 2));
      if (i + 2 < run.length) tokens.push(run.slice(i, i + 3));
    }
  }
  for (const word of normalized.match(WORD_RUN) || []) tokens.push(word);
  return tokens;
}

export function termFrequency(tokens) {
  const tf = new Map();
  for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
  return tf;
}

export { STOPWORDS };
