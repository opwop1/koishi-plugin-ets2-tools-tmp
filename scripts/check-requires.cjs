#!/usr/bin/env node
/**
 * 依赖完整性检查：找出「用了某个模块但没 require」的文件。
 *
 * 这类问题语法检查查不出，只有执行到那一行才会 ReferenceError，
 * 已经在项目中出现过多次（qqOfficial、netConfig），所以单独做成脚本。
 *
 * 用法：node scripts/check-requires.cjs
 * 退出码：0=通过，1=有问题
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/** 需要检查的「变量名 → 模块文件名」映射 */
const DEPS = {
    netConfig: 'netConfig',
    qqOfficial: 'qqOfficial',
    messageRender: 'messageRender',
    imageSizeUtil: 'imageSize',
    tileMapInfo: 'tileMapInfo',
    qqMediaUpload: 'qqMediaUpload',
    qqMarkdown: 'qqMarkdown',
    localImageHost: 'localImageHost',
    concurrency: 'concurrency',
    apiLog: 'apiLog',
    guildBind: 'guildBind',
    tmpIdPicker: 'tmpIdPicker',
};

/** 跳过目录 */
const SKIP_DIRS = ['node_modules', '.tmpcheck', 'data', 'package', '.git', 'dist', 'scripts'];

function walk(dir, out = []) {
    for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        if (st.isDirectory()) {
            if (SKIP_DIRS.includes(f)) continue;
            walk(p, out);
        } else if (f.endsWith('.js')) {
            out.push(p);
        }
    }
    return out;
}

const problems = [];

for (const tree of ['src', 'lib']) {
    const base = path.join(ROOT, tree);
    if (!fs.existsSync(base)) continue;

    for (const file of walk(base)) {
        const src = fs.readFileSync(file, 'utf8');
        const rel = path.relative(ROOT, file);

        for (const [varName, moduleName] of Object.entries(DEPS)) {
            // 跳过模块自身
            if (path.basename(file) === `${moduleName}.js`) continue;

            // 是否以 `xxx.` 形式使用（排除注释行、字符串字面量、对象属性）
            const usedLines = src.split('\n').filter(l => {
                const t = l.trim();
                if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return false;

                // 去掉字符串字面量后再判断，避免把 '...qqOfficial.publicBaseUrl...' 当成代码
                const noStr = l
                    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
                    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
                    .replace(/`(?:[^`\\]|\\.)*`/g, '``');

                const re = new RegExp(`\\b${varName}\\s*\\.`);
                if (!re.test(noStr)) return false;

                // 排除对象属性：cfg.qqOfficial.xxx
                const asProperty = new RegExp(`[.\\w]\\s*\\.\\s*${varName}\\s*\\.`).test(noStr);
                if (asProperty) return false;

                return true;
            });
            if (usedLines.length === 0) continue;

            // 是否 require 了（允许变量名与文件名不同）
            const re = new RegExp(`(?:const|let|var)\\s+${varName}\\s*=\\s*require\\(`);
            const required = re.test(src);

            if (!required) {
                problems.push({
                    file: rel,
                    varName,
                    moduleName,
                    sample: usedLines[0].trim().slice(0, 80),
                });
            }
        }
    }
}

if (problems.length === 0) {
    console.log('✓ 依赖检查通过：没有「用了但未 require」的模块');
    process.exit(0);
}

console.error(`✗ 发现 ${problems.length} 处缺失的 require：\n`);
for (const p of problems) {
    console.error(`  ${p.file}`);
    console.error(`    使用 ${p.varName}. 但未 require → 应引入 ${p.moduleName}.js`);
    console.error(`    首次使用: ${p.sample}`);
    console.error('');
}
process.exit(1);
