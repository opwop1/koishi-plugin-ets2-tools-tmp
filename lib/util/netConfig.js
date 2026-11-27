/**
 * 网络请求参数配置：统一管理超时时间与重试策略。
 *
 * 背景：
 * 插件里原本有 41 处硬编码 `timeout: 10000/15000/20000/30000`，
 * 用户无法根据自己网络状况调整。这里集中成可配置项。
 *
 * 分三类超时（值不同是有原因的）：
 * - apiTimeout      访问上游 API（evm / trucky / 车队平台），默认 10 秒
 * - renderTimeout   puppeteer 加载页面（含瓦片），默认 20 秒
 * - imageUploadTimeout  上传图片（体积大），默认 30 秒
 *
 * 重试：
 * - retryCount    失败重试次数（沿用原有 apiRetryCount）
 * - retryDelay    首次重试等待（毫秒），之后线性递增
 */

/** 默认值（与改动前保持一致，避免行为突变） */
const DEFAULTS = {
    apiTimeout: 10000,
    renderTimeout: 20000,
    imageUploadTimeout: 30000,
    retryCount: 2,
    retryDelay: 500,
};

/** 运行时配置（由 init 注入） */
let current = { ...DEFAULTS };

/**
 * 初始化（在插件 apply 时调用一次）。
 *
 * @param {object} cfg 插件配置
 */
function init(cfg) {
    const c = cfg || {};
    const num = (v, def, min, max) => {
        const n = Number(v);
        if (!Number.isFinite(n) || n < min) return def;
        return Math.min(max, Math.floor(n));
    };

    current = {
        apiTimeout: num(c.apiTimeout, DEFAULTS.apiTimeout, 1000, 120000),
        renderTimeout: num(c.renderTimeout, DEFAULTS.renderTimeout, 1000, 300000),
        imageUploadTimeout: num(c.imageUploadTimeout, DEFAULTS.imageUploadTimeout, 1000, 300000),
        retryCount: num(c.apiRetryCount, DEFAULTS.retryCount, 0, 10),
        retryDelay: num(c.apiRetryDelay, DEFAULTS.retryDelay, 0, 10000),
    };
}

/** 当前生效的配置（只读副本） */
function get() {
    return { ...current };
}

/** 访问上游 API 的超时 */
function apiTimeout() {
    return current.apiTimeout;
}

/** puppeteer 页面加载的超时 */
function renderTimeout() {
    return current.renderTimeout;
}

/** 图片上传的超时 */
function imageUploadTimeout() {
    return current.imageUploadTimeout;
}

/** 失败重试次数 */
function retryCount() {
    return current.retryCount;
}

/** 首次重试等待（毫秒） */
function retryDelay() {
    return current.retryDelay;
}

module.exports = {
    DEFAULTS,
    init,
    get,
    apiTimeout,
    renderTimeout,
    imageUploadTimeout,
    retryCount,
    retryDelay,
};
