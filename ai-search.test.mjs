#!/usr/bin/env node
// 端到端测试 ai-search.js 支持的站点：发送 ?q=你好，判断是否自动提交
// 成功判定：URL 跳转到会话地址（去 q 参数后比较）；兜底：输入框"你好"由有变无
// gemini 特殊：预热扩展会交换页面致会话死亡，存在 gemini.google.com/app/xxx 标签页即通过
// 站点自动从 ai-search.js 的 @description 提取；成功缓存 1 小时（~/.cache/ai-search-test-results.txt）

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = new URL('./ai-search.js', import.meta.url);
const CACHE = path.join(os.homedir(), '.cache', 'ai-search-test-results.txt');
const ERRLOG = '/tmp/ai-search-test-errors.log';
const TTL = 3600_000;
const POLL_TIMES = 12;
const POLL_INTERVAL = 3000;
const Q = encodeURIComponent('你好');

// 自动从 ai-search.js 的 @description 提取 ?q={query} 站点地址
const SITES = [...new Set(fs.readFileSync(SCRIPT, 'utf8')
  .match(/[\w.-]+(?:\/[\w./#-]*)?\?q=\{query\}/g) ?? [])]
  .map((s) => `https://${s.replaceAll('{query}', Q)}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logErr = (msg) => fs.appendFileSync(ERRLOG, `${msg}\n`);

// bsk 出错时可能 exit 0 但 stdout 是 "error: ..." 文本，需检查内容
function bskRun(args, env) {
  let out = '';
  try {
    out = execFileSync('bsk', args, { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || String(e));
  }
  if (/^error:/m.test(out)) throw new Error(out.split('\n').find((l) => l.startsWith('error:')) ?? out);
  return out;
}

const bskJson = (args, env) => {
  try {
    return JSON.parse(bskRun(args, env));
  } catch {
    return null;
  }
};

const closeScope = (scope) => {
  try { bskRun(['close', '--scope', scope]); } catch {}
};

// 每站独立 scope 免 observation；commit 尽早返回，避免重页面在 load 前完成提交导致 landing 采到会话地址
function openSite(scope, url) {
  try {
    const out = bskRun(['open', url, '--scope', scope, '--quiet', '--wait-until', 'commit', '--timeout-ms', '30000']);
    return out.match(/url="([^"]*)"/)?.[1] ?? '';
  } catch (e) {
    logErr(`[${url}] open 失败: ${e.message.split('\n')[0]}`);
    return '';
  }
}

const readPage = (scope) => bskJson(['read', '--scope', scope, '--quiet', '--max-bytes', '1048576']);

const readEditor = (scope) => JSON.stringify(bskJson([
  'read', '--scope', scope, '--quiet', '--max-bytes', '65536',
  '--selector', 'textarea, div[contenteditable="true"]',
  '--fields-json', '[{"key":"v","read":"value"},{"key":"t","read":"text"}]',
])?.items ?? []);

const pageText = (snap) => (snap?.items ?? []).map((it) => Object.values(it.values ?? {}).join(' ')).join(' ');

// 去掉 q 参数再比较：脚本消费 q（replaceState）不算跳转，跳到会话地址才算
const normUrl = (u) => u.replace(/[?&]q=[^&#]*/, '');

// 启动时读一次缓存即可（每个 host 每轮只测一次）
const cacheLines = fs.existsSync(CACHE) ? fs.readFileSync(CACHE, 'utf8').split('\n') : [];const isCached = (host) => cacheLines.some(
  (l) => l.startsWith(`${host}|success|`) && Date.now() - Number(l.split('|')[2]) * 1000 < TTL,
);

const cacheSuccess = (host) => {
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.appendFileSync(CACHE, `${host}|success|${Math.floor(Date.now() / 1000)}\n`);
};

fs.rmSync(ERRLOG, { force: true });
const results = [];

// 观察会话：tab list 要求 scope 里有活跃会话，而 gemini 的会话会被预热扩展换走
const KEEP_SCOPE = `ai-search-keep-${Date.now()}`;
try { bskRun(['open', 'https://example.com', '--scope', KEEP_SCOPE, '--quiet', '--timeout-ms', '15000']); } catch (e) {
  logErr(`[keepalive] 打开失败: ${e.message.split('\n')[0]}`);
}

const hasGeminiAppTab = () => (bskJson(['tab', 'list', '--scope', 'user', '--json'], { BSK_SCOPE: KEEP_SCOPE })?.tabs ?? [])
  .some((t) => /gemini\.google\.com\/app\/[0-9a-z]+/.test(t.url ?? ''));

for (const base of SITES) {
  const host = new URL(base).host;
  if (isCached(host)) {
    results.push([host, '跳过(1小时内已成功)']); // 跳过信息只在最后汇总输出一次
    continue;
  }

  console.log(`[${host}] 测试中...`);
  const scope = `ai-search-test-${Date.now()}-${host.replaceAll('.', '_')}`;
  let status = '失效';

  if (host === 'gemini.google.com') {
    openSite(scope, `${base}${Q}`); // 会话中断属预期
    for (let i = 0; i < POLL_TIMES; i++) {
      await sleep(POLL_INTERVAL);
      if (hasGeminiAppTab()) {
        status = '成功';
        break;
      }
    }
  } else {
    const landing = normUrl(openSite(scope, `${base}${Q}`));
    if (!landing) {
      status = '打开失败';
    } else {
      let snap = null;
      let filled = false; // 输入框里出现过"你好"
      let edHas = false;  // 最近一次轮询时输入框是否含"你好"
      for (let i = 0; i < POLL_TIMES; i++) {
        await sleep(POLL_INTERVAL);
        snap = readPage(scope);
        const cur = normUrl(snap?.page_url ?? '');
        if (cur && cur !== landing) {
          status = '成功';
          break;
        }
        edHas = readEditor(scope).includes('你好');
        if (!filled && edHas) filled = true;
        if (filled && !edHas) {
          status = '成功';
          break;
        }
      }
      if (status === '失效') {
        if (filled && edHas) {
          status = '已填入未提交';
        } else if (snap && /登录|登陆|扫码|Sign in|Log in|sign in|log in/.test(pageText(snap))) {
          status = '未登录';
        }
      }
    }
  }

  if (status === '成功') cacheSuccess(host);
  console.log(`[${host}] ${status}`);
  results.push([host, status]);
  closeScope(scope);
}

console.log('\n===== 测试汇总（?q=你好）=====');
console.log(results.map(([h, s]) => `${h.padEnd(28)} ${s}`).join('\n'));
const failed = results.filter(([, s]) => s !== '成功' && !s.startsWith('跳过')).length;
console.log(`\n共 ${results.length} 个站点，失败 ${failed} 个`);
closeScope(KEEP_SCOPE);
