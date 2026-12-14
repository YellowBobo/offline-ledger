# 行账 · 离线（offline-ledger）

> **个人自用版声明**：这是一个作者为自己方便而写的 **个人自用版** Android 离线记账 App，
> 不是成熟商业产品，也没有经过广泛的机型/版本测试。代码、识别规则与界面状态都以作者本人手机
> （荣耀 AAP-AN00 / Android 16，MagicOS）上的实测为准。欢迎参考、Fork 与自行修改，但请自行评估风险。

## 开发目的

- **自动识别个人付款记录**：通过 Android 无障碍服务读取付款页面文字；页面文字不足或读不到时，用无障碍截屏 + 本机离线 OCR 兜底；也可点侧边悬浮球，对支付宝账单列表整屏截图做离线 OCR 后批量解析。
- **按旅行时间分段记账**：事先/事后圈定行程的时间区间，消费按付款时间自动归属到对应行程，减少手动记账与分类；也可以单笔手动指定任意行程（包括未开始/已结束行程）或「日常」。
- **人工优先、可纠正**：所有自动判断都可以在界面里改；人工归属锁定后不会被区间重算覆盖。

## 功能概览

- 手动记账、编辑、删除；批量选择删除错误记录；从「删除交易」审计快照一键恢复被删交易。
- 行程：新建（支持过去/未来起点）、调整区间（带影响预览）、结束（仅结束 / 结束并新建）、取消、删除（消费转为日常并人工锁定）。
- 分类：按页面分类/商家关键词自动推荐；商家规则；未分类允许存在。
- 识别与待复核：缺商家、缺付款时间、退款未关联、疑似重复等进入「待复核」；待复核不计入已入账净消费。
- 去重：可靠支付标识 HMAC 去重；无标识时按「同商家同金额同性质 ±2s」软去重（时间近似时 ±90s）、未知商家补全；近似重复只提示不吞单。
- 退款与资金往来：退款必须关联原支出且累计不超过原支出；转账/投资理财/收入等资金往来不计入普通消费净额。
- 悬浮球扫描：开启监测后，应用退到后台时右侧显示「扫」悬浮球；在支付宝账单列表页点击它 → 无障碍截屏（仅内存）→ 本机 Tesseract OCR → 解析列表行 → 导入账本。
- 隐私：无 INTERNET 权限；账本 Keystore + AES-GCM 加密保存在 `no_backup/ledger.aesgcm`；截图只在内存中处理，不落盘；不保存页面原文。

## 使用说明

> 当前发布包是 **个人自用版**、仅 `arm64-v8a`、Android 8.0+（minSdk 26），APK 为 **debug 签名**；安装后需要手动授权无障碍与通知权限。

### 1. 安装与启动
1. 从 Release 下载 `offline-ledger-v0.1.0-debug.apk` 并安装（`adb install -r -t app-debug.apk` 或手机直接点安装）。
2. 首次打开是空账本；顶部四个标签：账本 / 行程 / 识别 / 设置。

### 2. 手动记账与行程
- 账本页「＋ 记一笔」手动记账（金额、商家、付款时间、性质、类别、归属）。
- 行程页「＋ 新建」创建行程（开始时间可以是过去或未来；结束时间可留空表示进行中）。
- 调整 / 结束 / 取消 / 删除行程都会先给出「影响预览」；人工锁定归属不会被覆盖。
- 单笔点开可改商家 / 金额 / 时间 / 类别 / 归属，也可以人工指定任意行程（含未开始、已结束）或「日常」。

### 3. 开启自动监测
- 设置 → 「打开系统授权」开启无障碍服务（行账 · 离线）；允许通知。
- 勾选需要监测的应用（微信 / 支付宝 / 云闪付），点「开始监测」。
- 开启后会有常驻通知，可随时点「停止监测」；通知权限关闭会自动停止。
- 识别到的付款：有明确成功证据 + 金额 + 时间 → 「已入账」；信息不全、疑似重复、退款未关联 → 「待复核」（不计入净消费，需人工确认）。

### 4. 悬浮球扫描支付宝账单列表
- 监测开启后，行账退到后台时右侧出现「扫」悬浮球（可拖动）。
- 打开支付宝 → 我的 → 账单（账单列表页），点悬浮球：截屏（仅内存）→ 本机 OCR → 解析列表行 → 导入账本。
- 只扫描当前屏幕内**完整显示**的记录行；屏幕底部被遮挡 / 时间缺失的行不会录入。

### 5. 待复核 / 清理 / 恢复
- 待复核行可在详情里修改并勾「确认入账」，或「排除这条候选」。
- 批量删除：账本页「批量选择」→ 勾选 / 全选 →「删除所选」→ 确认弹窗。
- 删除的交易保存在「最近修改记录」审计快照里，设置页可点「恢复被删交易」找回。

### 6. 电脑预览（不接手机）
- 打开 `行账-离线交互预览.html`（或 `node build-preview.cjs` 重新生成）：仅页面内存，刷新即清空；不具备跨应用监测与 OCR。

## 隐私与安全设计

| 项目 | 做法 |
|---|---|
| 网络 | AndroidManifest 不申请 INTERNET / ACCESS_NETWORK_STATE；无云服务、无统计 SDK |
| 账本存储 | Android Keystore 密钥 + AES-GCM，`getNoBackupFilesDir()/ledger.aesgcm`，AtomicFile 原子写，revision 乐观并发校验 |
| 登录/敏感页 | 检测到支付密码/验证码/付款码/收款码页面直接跳过，不保存原文 |
| 截图 | 无障碍 `takeScreenshot` 获取 HardwareBuffer，`copy(ARGB_8888)` 成软件位图后仅内存 OCR，不写文件 |
| 备份 | `allowBackup=false`、自定义 backup_rules / data_extraction_rules 排除 |
| WebView | 禁止网络加载、禁止文件访问、外部导航拦截、CSP `connect-src none` |
| 通知 | 常驻通知显示监测状态，可一键停止；通知权限被关闭时监测自动停止 |

## 架构

```text
Android MainActivity（原生壳）
   └─ 内置 WebView（index.html / app.js / app.css）
        └─ core.js（纯 JS 唯一业务核心：解析 / 分类 / 归属 / 去重 / 汇总 / 预览）
             └─ repository.js → LedgerBridge (JavascriptInterface) → EncryptedStore (AES-GCM)

AccessibilityService `ScreenTextService`
   ├─ 无障碍事件 → 读取白名单应用页面文字 → 内存队列 → 服务内 WebView worker.js → core.js
   ├─ 页面文字 < 40 字 → takeScreenshot → ScreenOcr (Tesseract4Android) → 同一 worker → core.js
   └─ 悬浮球 → 支付宝账单列表截图 OCR → parseListRows → ingestListRows
```

### 识别链路要点

- 无障碍文字：`ScreenTextService.scanPage` 收集可访问节点文字（仅内存），敏感页跳过；文件里还包含「列表页守卫」——`parseReceipt` 遇到 ≥2 行账单列表格式直接拒绝，避免把支付宝列表页当单笔凭证。
- OCR：Tesseract4Android 4.8.0（JitPack，Tesseract 5.5.1），中文模型 `assets/tessdata/chi_sim.traineddata` 随 APK 打包，运行时离线；`PSM_SINGLE_BLOCK`；列表扫描会裁掉截图左侧 16% 的图标列并缩到 900 宽再识别。
- 列表解析 `parseListRows`：支持「标题 + 金额同一行」与金额单独一行的两种排版；**没有付款时间的行（如屏幕底部被遮挡的最后一行）不录入**；带 `* # ×` 或前缀 `x` 的 OCR 掩码当作「未知收款方」+ 待复核；`收入 / 投资理财 / 转账` 跳过；退款按名称/金额配对。
- 人工归属优先：`assignmentMode=MANUAL` 的归属不会被区间调整覆盖；结束行程只影响新消费的自动匹配。

## 目录结构

```text
app/
  build.gradle                    应用模块（含 release 签名配置读取 keystore.properties）
  src/main/
    AndroidManifest.xml
    java/cn/local/ledger/
      MainActivity.java           入口、WebView 壳、悬浮球显隐调度
      EncryptedStore.java         Keystore + AES-GCM 加密存储
      LedgerBridge.java           JS ↔ 原生桥
      LocalWebView.java           安全 WebView 设置
      ScreenTextService.java      无障碍采集、OCR 兜底、悬浮球、列表扫描
      ScreenOcr.java              Tesseract4Android 封装
      MonitorControl.java         监测开关 / 诊断计数 / 常驻通知
    assets/
      core.js                     解析 / 入账 / 去重 / 归属 / 汇总（可 Node 测试）
      repository.js / app.js / app.css / index.html
      worker.js / worker.html     服务内后台处理器
      tessdata/chi_sim.traineddata
    res/                          图标、样式、无障碍与备份规则
build-apk.cmd / build-apk.sh      Windows / Git-Bash 构建入口（debug）
build-release.cmd                 release 构建入口（需 keystore.properties）
build-preview.cjs                 生成单文件离线预览 HTML
tests/                            Node 测试（core / repository / ui / safety）
行账-离线交互预览.html            单文件电脑预览（仅内存，刷新即清空）
```

## 构建

环境要求：JDK 17+（作者用 JDK 21）、Android SDK platform 35 + build-tools 35.0.0、Gradle 8.9、Android Gradle Plugin 8.7.3（缓存于 GRADLE_USER_HOME）。依赖：Tesseract4Android 4.8.0（JitPack）。

`settings.gradle` 中 `gradle.startParameter.setOffline(true)` 强制离线构建。首次（或清空缓存后）需要临时注释该行联网预热一次：会从 google/mavenCentral 拉 AGP 与依赖，从 jitpack.io 拉 Tesseract4Android。之后恢复离线行即可完全离线构建。

```bat
rem Windows（可先设置 JAVA_HOME / ANDROID_HOME / GRADLE_USER_HOME / GRADLE_BIN 覆盖默认值）
build-apk.cmd
rem 产物: app/build/outputs/apk/debug/app-debug.apk

rem Git-Bash / MSYS
./build-apk.sh
```

默认脚本里的 JAVA_HOME / ANDROID_HOME / GRADLE_USER_HOME / GRADLE_BIN 是作者本机路径（`D:\AI\_engines\...`），请用环境变量覆盖。

### 发布版（release）

```bat
copy keystore.properties.example keystore.properties
rem 编辑 keystore.properties 填入自己的 keytool 生成的 keystore 路径/密码/别名
build-release.cmd
rem 产物: app/build/outputs/apk/release/app-release.apk
```

`keystore.properties` 与 keystore 文件已在 `.gitignore` 中，不会提交。

### 电脑预览

```bash
node build-preview.cjs
rem 生成 行账-离线交互预览.html，直接浏览器打开；只存页面内存，刷新即清空，不模拟加密持久化
```

## 测试

```bash
node --test --test-isolation=none tests/*.test.cjs
```

当前 110 条：核心规则（金额解析、行程/归属、去重、退款、列表解析、批量删除/恢复等）、存储适配模拟、模拟 DOM 操作、源码静态隐私检查与预览 CSP 哈希。修改界面后请先运行 `node build-preview.cjs` 再跑 `safety.test.cjs`。

## 可能存在的问题 / 已知限制（个人自用版）

- 只在作者本人的荣耀手机（Android 16 / API 36）上真机验证；其他机型/系统未测试。
- 需要手动授权「无障碍服务」与通知权限；部分厂商会限制后台存活。
- 依赖 Android 11+ 的无障碍 `takeScreenshot` 截屏（`ScreenOcr`），低版本无 OCR 兜底。
- OCR 精度有限：可能读错商家名/金额（读错的行会进「待复核」，不会自动计入已入账）。
- 支付宝/微信界面改版可能导致解析失效；目前仅针对支付宝/微信的若干页面排版。
- 仅打包 arm64-v8a；minSdk 26 / targetSdk 35。
- 没有备份导出、应用生物识别锁、通用撤销、多语言；不要当作唯一账本保存重要数据。
- 个人自用版，不保证兼容性与及时维护。
- OCR 会把支付宝掩码名（如 **洋）读成各种字形（坊洋 / ##洋 / *#*洋），虽然统一归为「未知收款方」进待复核，但仍可能产生重复待复核行。
- 同一屏重复扫描时，如果 OCR 把商家名/金额读错，可能生成新的待复核记录；需要手动批量删除。
- 账单列表滚动/截断、字体变化、繁体界面都可能影响 OCR 结果。
- 批量删除后可在「设置 → 最近修改记录 → 恢复被删交易」找回；本版没有导出/备份，卸载或清数据会永久丢失账本。
- 悬浮球/无障碍在部分厂商系统上可能被系统自动杀掉或禁用，需手动重新开启监测。
- 当前 Release 附件为 debug 签名 APK，不是正式 release 签名；若要发布正式版请用自己的 keystore 重新构建。

## 问题反馈

- 遇到问题或有建议，欢迎在 GitHub Issues 提交：https://github.com/YellowBobo/offline-ledger/issues
- 也可以联系 QQ：2054075369

## 许可

本项目代码采用 MIT License（见 LICENSE）。

第三方组件：Tesseract4Android 4.8.0（Apache-2.0，内含 Tesseract OCR 5.5.1 / Leptonica / libjpeg / libpng）、`tessdata` 的 chi_sim 模型（Apache-2.0）。