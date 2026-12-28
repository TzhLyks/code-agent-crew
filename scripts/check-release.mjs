// Offline publication checks. Scan only release files, never the user's .cac history.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const at=name=>path.join(root,name);
const read=name=>fs.readFileSync(at(name),'utf8');
const json=name=>JSON.parse(read(name));
const manifest=json('plugins/code-agent-crew/.claude-plugin/plugin.json');
const market=json('.claude-plugin/marketplace.json');
assert.equal(market.plugins[0].name,manifest.name);
assert.equal(market.plugins[0].source,'./plugins/'+manifest.name);
assert.equal(manifest.license,'MIT');
assert.equal(manifest.userConfig.prompt_history.default,false);
assert.equal(read('plugins/code-agent-crew/LICENSE'),read('LICENSE'));
assert.match(read('LICENSE'),/^MIT License/);
for (const name of ['README.md','CHANGELOG.md']) assert.ok(read(name).includes(manifest.version),name);
const inGit=fs.existsSync(at('.git'));
function list(dir='') {
  return fs.readdirSync(at(dir),{withFileTypes:true}).flatMap(e=>{
    const name=path.posix.join(dir,e.name);
    if (e.name==='.git') return [];
    return e.isDirectory()?list(name):[name];
  });
}
const files=new Set(inGit?execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean):list());
assert.ok(files.has('LICENSE') && files.has('docs/banner.svg') && files.has('.github/workflows/ci.yml'));
const sensitivePath=/(^|\/)(?:\.cac|\.repo-crew|\.go-crew|\.opencode|\.omc|\.claude|\.env(?:\..*)?|node_modules|credentials|outputs|opencode\.jsonc?)(?:\/|$)|\.(?:zip|log|key|pem|p12|tgz)$/i;
const signals=[
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,}|sk-[a-zA-Z0-9_-]{30,}|AKIA[A-Z0-9]{16})\b/,
  /(?:https?|postgres(?:ql)?|mysql):\/\/[^/\s:@]+:[^/\s@]+@/i,
  /(?:[a-z]:[\\/]Users[\\/]|\/Users\/|\/home\/)[\p{L}\d._-]+[\\/]/iu
];
for (const name of files) {
  assert.ok(!sensitivePath.test(name),'Local state in release: '+name);
  assert.ok(fs.lstatSync(at(name)).isFile(),'Links are not release files: '+name);
  if (name==='plugins/code-agent-crew/.claude-plugin/icon.png') continue;
  const body=read(name);
  assert.ok(!body.includes('\0'),'Unexpected binary: '+name);
  if (name.endsWith('.json')) json(name);
  for (const [i,line] of body.split('\n').entries()) {
    if (signals.some(rule=>rule.test(line))) throw new Error('Review sensitive content at '+name+':'+(i+1));
  }
  if (name.endsWith('.md') && !name.startsWith('plugins/')) {
    for (const [,link] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|#)/.test(link)) continue;
      const ref=path.posix.normalize(path.posix.join(path.posix.dirname(name),link.split('#')[0]));
      assert.ok(files.has(ref)||[...files].some(f=>f.startsWith(ref+'/')),name+' links to missing '+ref);
    }
  }
}
console.log('Checked %d release files for version %s',files.size,manifest.version);
execFileSync(process.execPath,[at('scripts/demo.mjs')],{cwd:root,stdio:'inherit'});
