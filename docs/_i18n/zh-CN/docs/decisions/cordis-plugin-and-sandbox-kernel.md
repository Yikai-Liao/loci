---
status: active
branch: main
affects:
  - packages/core/src/kernel.ts
  - packages/core/src/client/view-host.ts
  - packages/core/src/types.ts
---

# 采用 Cordis 插件内核与三级视图舞台沙箱隔离

## 最终决定

Loci 在宿主机与浏览器客户端双端统一采用 `@deepseek-ai/cordis`（`4.1.0`）作为服务注册与可逆副作用（Reversible Effect）生命周期内核：

- **宿主机服务（`ctx.loci` 上的 `LociHostService`）：** 静态检查基于统一仓库扫描器派发类型化 `"loci/check"` 事件，常驻文档篇幅预算（`budgets`）与自定义规则均通过可逆 `ctx.effect` 挂载与卸载。
- **浏览器舞台服务（`ctx.views` 上的 `ViewsService`）：** 按 `driverId`（`svg-inline`、`json-canvas`、`dom-module`、`iframe-sandbox` 及插件扩展驱动）分发挂载，消除集中式硬编码后缀分支。
- **获取即登记的子 `Fiber` 作用域：** 每个挂载的 `<loci-view>` 运行在独立子 `Fiber` 中，绑定 `ctx.signal`（`AbortSignal`）与逆序执行的 `ctx.onDispose` / `ctx.effect` 清理栈；即使 Agent 编写的实验组件在 `mount()` 半途抛错、异步加载期间被移除或触发热重载，已申请的定时器、端口与 DOM 也能按获取逆序彻底回收，且单个清理异常绝不阻断后续回收。
- **三级爆炸半径隔离（`isolation: "none" | "shadow" | "iframe"`）：** `shadow` 将组件 `<style>` 封死在 `ShadowRoot` 内；`iframe` 在不透明 `null` 源的 `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` 中执行不可信脚本，仅通过单次随机数认证的 `MessageChannel` 回传状态与异常。
- **单一拉取式状态源（`controller.snapshot?()`）：** 复制帧状态时只从唯一的同步 `snapshot()` 拉取并叠加步骤号与捕获异常。

## 放弃的候选方案

- **直接依赖 `@deepseek-ai/dsh-*` 的 `0.2.3-alpha.*` 内部包：** 内部接口尚未稳定；而底层的 `@deepseek-ai/cordis@4.1.0` 已是稳定 MIT 包，足以提供完整的 `Context` / `Service` / `Fiber` 能力。
- **仅靠 `mount()` 返回值注册 `destroy()`：** 当 Agent 投放到 `_views/` 的半成品组件在启动定时器或音频节点后半途抛错时，根本走不到 `return` 语句，极易造成热更新泄漏。
- **同时保留 `ctx.setState()` 推送与 `controller.getState()` 拉取两套状态源：** 双权威状态通道会导致人类看到的画面与复制出的 `[Loci Context Pointer]` 状态不一致。

## 已作废的旧行为与兼容边界

- 已废除 `DefineViewsOptions.mountAdapter` 回调参数，统一由 `ViewFrameworkAdapter`（`ctx.views.registerFramework` / `options.frameworks`）承接；严禁在公共入口恢复回调式适配器参数。
- 已废除 `ctx.setState()`、`ctx.getState()` 与 `ViewController.getState()`，统一收敛至单一拉取接口 `ViewController.snapshot?()`。
