import console from 'node:console';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/**
 * 生成用于 Web 一键更新清单签名的 Ed25519 密钥对。
 *
 * 用法：
 *   node scripts/generate-signing-key.mjs [--out-dir ./tmp-keys]
 *
 * 注意：
 *   - 公钥（update-public-key.pem）可提交到仓库 deploy/runtime/update-public-key.pem 并内置到镜像；
 *   - 私钥（update-private-key.pem）绝不能提交到仓库，只写入 GitHub Actions Secret：UPDATE_SIGNING_PRIVATE_KEY。
 */

const idx = process.argv.indexOf('--out-dir');
const outDir = path.resolve(idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : './.keys');

mkdirSync(outDir, { recursive: true });
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const pubPath = path.join(outDir, 'update-public-key.pem');
const privPath = path.join(outDir, 'update-private-key.pem');

if (existsSync(privPath) || existsSync(pubPath)) throw new Error('Refusing to overwrite signing keys');
writeFileSync(privPath, privPem, { mode: 0o600, flag: 'wx' });
writeFileSync(pubPath, pubPem, { mode: 0o644, flag: 'wx' });

console.log(`Generated Ed25519 keypair in ${outDir}:`);
console.log(`  Public key  (safe for image/repo): ${pubPath}`);
console.log(`  Private key (KEEP SECRET, CI only): ${privPath}`);
console.log('');
console.log('Next steps:');
console.log(`  1. cp "${pubPath}" deploy/runtime/update-public-key.pem`);
console.log('  2. Add contents of update-private-key.pem to GitHub Actions secret UPDATE_SIGNING_PRIVATE_KEY');
console.log(`  3. Delete ${privPath} from local disk after saving to your password manager / CI secret.`);
