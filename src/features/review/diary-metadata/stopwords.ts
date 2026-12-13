/**
 * Function words, time words and very common verbs that make poor photo names.
 * Segmentation has no part-of-speech tags, so common verbs are listed by hand.
 */
export const STOPWORDS: ReadonlySet<string> = new Set(
  (
    "我们 你们 他们 她们 它们 自己 大家 这个 那个 这些 那些 这里 那里 这样 那样 什么 怎么 为什么 " +
    "因为 所以 但是 可是 而且 然后 于是 如果 虽然 已经 还是 就是 不是 没有 可以 可能 应该 需要 " +
    "一直 一起 一下 一点 一些 一个 一只 一边 今天 昨天 明天 前天 早上 早晨 晚上 中午 下午 现在 " +
    "终于 突然 好像 似乎 非常 特别 真的 有点 比较 还有 以及 或者 总是 常常 每天 这次 那次 " +
    "时候 地方 东西 事情 感觉 样子 看着 看起来 好多 很多 许多 有些 所有 每个 另外 其实 当然 " +
    "竟然 居然 果然 依然 仍然 刚刚 刚才 马上 立刻 慢慢 轻轻 悄悄 找到 发现 看到 看见 觉得 知道 " +
    "开始 结束 变成 成为 起来 出来 过来 回来 进去 出去 下来 上去 喜欢 想要 准备 决定 愿意 " +
    "猫咪 小猫 主人 宝宝 孩子 周末 今年 去年 明年 这天 那天 一天 一会 一会儿 不过 不要 不会 不能 " +
    "还要 只是 只有 正在 一定 一样 一切 之后 之前 以后 以前 同时 时间 心情 开心 高兴 可爱"
  ).split(/\s+/u),
);
