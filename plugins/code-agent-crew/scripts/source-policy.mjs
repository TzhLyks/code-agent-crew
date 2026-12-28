// Shared by Git review, project search and memory. No raw log or credential
// files are eligible for indexing. Treat approved paths as untrusted text.
import path from 'node:path';
import { constants } from 'node:fs';
import { open,realpath } from 'node:fs/promises';
import { statIfPresent } from './state.mjs';

export const migrations=/(?:^|\/)\.env\.migrations$/i;
const privatePath=/(?:^|\/)(?:\.env(?:[.-]|$)|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.git(?:\/|$)|\.ssh\/|\.aws\/|\.kube\/|\.claude\/|\.omc\/|\.(?:cac|repo-crew|go-crew)(?:\/|$)|id_(?:rsa|ecdsa|ed25519)|(?:thinking|diff)\.md$)|(?:^|[._/-])(?:passwords?|credentials?|secrets?|private[-_]?key|auth[-_]?token)(?:[._/-]|$)|\.(?:pem|key|pfx|p12|jks|kdbx)$/i;
export const credential=/(?:-----BEGIN [\w ]*(?:PRIVATE KEY|CERTIFICATE)-----|\b(?:Bearer|Basic)\s+[a-z0-9_+./=-]{6,}|(?:password|passwd|pwd|api[-_ ]?key|secret|token|private[-_ ]?key|authorization|cookie|dsn|database_url|connection_string)["'\x60]?\s*(?::=|[:=])\s*(?!\s*$)|:\/\/[^/\s]*:[^/\s]*@|\b(?:gh[pousr]_|github_pat_|glpat-|sk-(?:proj-)?|xox[baprs]-|AKIA)[a-z0-9_-]{10,})/i;
export function restricted(name) {
  return !name || /[\p{Cc}\p{Cf}\ufffd\\]|(?:^|\/)\.\.(?:\/|$)/u.test(name) ||
    privatePath.test(name) || credential.test(name);
}
export function sourcePath(name) {
  return !restricted(name) && !path.isAbsolute(name) && name.length<=260 &&
    !/[<>|\x60:]|(?:^|\/)(?:\.|vendor\/|node_modules\/|dist\/|build\/|coverage\/)/i.test(
      name.replace(/^\.github\/workflows\//,'').replace(/(^|\/)\.(gitlab-ci|golangci)\.ya?ml$/i,'$1config.yml')) &&
    (/\.(?:go|mod|sum|work|py|rb|rs|java|kt|cs|cpp|h|c|tsx?|jsx?|mjs|cjs|md|sql|ya?ml|toml|proto|vue|php|sh|json|tf|scala|swift|gradle|html|css)$/i.test(name) ||
      /(?:^|\/)(?:Dockerfile|Makefile)$/i.test(name));
}

export async function projectBytes(root,name,limit=2*1024*1024) {
  const file=path.resolve(root,name);
  if (path.relative(root,file).split(path.sep).join('/')!==name ||
      path.relative(await realpath(root),await realpath(file)).split(path.sep).join('/')!==name) throw new Error('Nonlocal source');
  const st=await statIfPresent(file);
  if (!st?.isFile() || st.nlink!==1 || st.size>limit) throw new Error('Linked, oversized or missing source');
  const handle=await open(file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const current=await handle.stat();
    if (current.dev!==st.dev || current.ino!==st.ino || current.nlink!==1 || current.size>limit) throw new Error('Changed source');
    return await handle.readFile();
  } finally { await handle.close(); }
}

// No attempt to reconstruct multiline secrets from partial diff hunks.
export function unsafeBlock(text,go=false) {
  if (go) text=text.replace(/^[+ -]?[ \t]*case[ \t]+[A-Za-z_]\w*:[ \t]*\r?$/gm,'');
  return /-----BEGIN |-----END (?:[\w ]*PRIVATE KEY|CERTIFICATE)-----|(?:secret|password|token|private[_-]?key|authorization)["']?\s*[:=]\s*(?:[|>][+-]?|["']?|.*\\)\s*$/im.test(text);
}

export function sanitizePatch(text,env,name='') {
  if (!text) return {text:'',redacted:false};
  if (/[\0\ufffd]|^(?:Binary files |GIT binary patch|.*mode (?:160000|120000)|index .* (?:160000|120000)$)/m.test(text) ||
      unsafeBlock(text,name.endsWith('.go'))) return;
  let redacted=false,content=false;
  const rows=text.split('\n').map(line=>{
    if (/^@@ /.test(line)) {
      content=true;
      if (credential.test(line)) redacted=true;
      return (env || credential.test(line)) ? line.replace(/(@@ .*? @@).*$/,'$1') : line;
    }
    if (!content && credential.test(line)) {redacted=true;return '[redacted]';}
    if (!content || !line || line.startsWith('\\ No newline')) return line;
    const body=line.slice(1).trim();
    // An exact variable reference has no literal value. Never exempt mixed expressions.
    if (!env && /\.ya?ml$/i.test(name) && /^X-Token:\s*(?:"\{\{\s*\$[a-z_]\w*\s*\}\}"|'\{\{\s*\$[a-z_]\w*\s*\}\}')$/i.test(body)) return line;
    if (!env && /_test\.go$/.test(name) && /^(?:testDSN\s*=\s*dsn|dsn\s*:=\s*fmt\.Sprintf\()$/.test(body)) return line;
    if (!credential.test(body) && (!env || !body ||
        /^(?:export +)?[A-Z_][A-Z_0-9]*=(?:"?\$(?:\{[A-Z_][A-Z_0-9]*\}|[A-Z_][A-Z_0-9]*)"?|(?:postgres(?:ql)?|mysql|sqlite3|true|false))$/.test(body))) return line;
    redacted=true;
    return line[0]+'[redacted]';
  });
  // Avoid publishing a Git object ID for the hidden file contents.
  const clean=rows.join('\n');
  return {text:redacted?clean.replace(/^index [0-9a-f]+\.\.[0-9a-f]+.*$/gm,'index [redacted]'):clean,redacted};
}
