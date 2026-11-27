/**
 * 批量并发工具：把「逐个 await」的循环改成「有限并发」。
 *
 * 背景：
 * 查询/定位/足迹的 `all` 批量查询原本是串行 `for...await`，
 * 5 个绑定就要等 5 轮网络请求（每轮含玩家信息 + 在线状态 + 可能的渲染）。
 *
 * 为什么不用 `Promise.all` 直接全并发：
 * - 图片模式每次会开一个 puppeteer page，全开会瞬时占满内存/CPU；
 * - 上游 API（evm / trucky）也不适合被瞬时并发打太多。
 *
 * 所以用「并发上限」控制，默认 3，兼顾速度与稳定。
 */

/** 默认并发上限（文本查询） */
const DEFAULT_TEXT_CONCURRENCY = 3;
/** 默认并发上限（图片渲染，每次开 puppeteer 页面） */
const DEFAULT_IMAGE_CONCURRENCY = 2;
/** 兼容旧名 */
const DEFAULT_CONCURRENCY = DEFAULT_TEXT_CONCURRENCY;

/**
 * 按并发上限依次执行任务，**保持结果顺序**与原数组一致。
 *
 * @param {Array} items 待处理项
 * @param {(item: any, index: number) => Promise<any>} worker 处理函数
 * @param {object} [opts]
 * @param {number} [opts.concurrency] 并发上限，默认 3
 * @param {(error: Error, item: any, index: number) => void} [opts.onError] 单项失败回调（不影响其他项）
 * @returns {Promise<Array>} 结果数组（顺序同 items；失败的项为 undefined）
 */
async function mapWithConcurrency(items, worker, opts) {
    const list = Array.isArray(items) ? items : [];
    const options = opts || {};
    const limit = Math.max(1, Number(options.concurrency) || DEFAULT_CONCURRENCY);
    if (list.length === 0) return [];

    const results = new Array(list.length);
    let nextIndex = 0;

    /** 单个「工人」：不断领取下一个索引，直到取完 */
    const runWorker = async () => {
        while (true) {
            const i = nextIndex++;
            if (i >= list.length) return;
            try {
                results[i] = await worker(list[i], i);
            } catch (error) {
                results[i] = undefined;
                if (typeof options.onError === 'function') {
                    try { options.onError(error, list[i], i); } catch { }
                }
            }
        }
    };

    const workers = [];
    const workerCount = Math.min(limit, list.length);
    for (let i = 0; i < workerCount; i++) {
        workers.push(runWorker());
    }
    await Promise.all(workers);
    return results;
}

/**
 * 便捷封装：并发查询多个 tmpId，过滤掉 null/undefined 结果。
 *
 * @param {string[]} ids
 * @param {(id: string) => Promise<any>} queryFn
 * @param {object} [opts] 透传给 mapWithConcurrency
 * @returns {Promise<Array>} 有效结果（保持顺序）
 */
async function queryMany(ids, queryFn, opts) {
    const results = await mapWithConcurrency(ids, (id) => queryFn(id), opts);
    return results.filter(r => r != null);
}

/**
 * 从插件配置里取并发数（带兜底）。
 *
 * @param {object} cfg 插件配置
 * @param {'text'|'image'} mode 模式：text=纯文本查询，image=需要 puppeteer 渲染
 * @returns {number} 并发数（1..10）
 */
function resolveConcurrency(cfg, mode) {
    const c = cfg && cfg.batchQuery;
    const raw = mode === 'image'
        ? (c && c.imageConcurrency)
        : (c && c.textConcurrency);
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1) return Math.min(10, Math.floor(n));
    return mode === 'image' ? DEFAULT_IMAGE_CONCURRENCY : DEFAULT_TEXT_CONCURRENCY;
}

module.exports = {
    DEFAULT_CONCURRENCY,
    mapWithConcurrency,
    queryMany,
    resolveConcurrency,
};
