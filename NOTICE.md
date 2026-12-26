# NOTICE · 致谢与许可说明

「家藏书架 / FamilyShelf」以 GNU Affero General Public License v3.0（AGPL-3.0）发布，完整许可文本见 [`LICENSE`](LICENSE)。

## 设计参考的开源项目

本项目为原创实现，未直接复制以下项目的源代码。但在产品设计、数据模型与元数据来源顺序上明确参考并受益于它们：

### dgahagan/shelf

- 仓库：https://github.com/dgahagan/shelf
- 许可：AGPL-3.0
- 参考内容：
  - 多来源级联元数据查询与合并：中文 ISBN 优先查询 NeoDB，其次 Open Library / Google Books；各来源独立超时、单点失败不影响整体。
  - 封面管线：远程封面本地缓存、封面缺失时兜底、手动上传 / URL / 移除。
  - 阅读日志模型：阅读（reading）与阅读场次（progress / minutes / pages / notes / quotes）分离；重读是独立的一次阅读；年度目标与阅读统计。
  - 多读者（含无账号读者）与「本地优先、数据属于家庭」的产品理念。
  - 选择 AGPL-3.0 作为本项目许可，以与所借鉴的生态保持一致。
- Shelf 的 README 与公开文档用于了解其功能边界与元数据来源说明；未复制其源代码、模板、静态资源或测试。

### 其他调研对象

- **janeczku/calibre-web**（https://github.com/janeczku/calibre-web，GPL-3.0）：电子书库的元数据、封面与筛选浏览体验；本项目仅作产品调研，未使用其代码或 Calibre 数据库。
- **bayang/jelu**（https://github.com/bayang/jelu）：自托管阅读清单与阅读状态跟踪的产品结构；仅作调研。
- **mstegmeyer/hootshelf**（https://github.com/mstegmeyer/hootshelf）：家庭共享书架、条码导入与阅读跟踪的场景划分；仅作调研。
- **dposten/family-library**（https://github.com/dposten/family-library）：家庭藏书、条码扫描与阅读状态的产品概念；仅作调研。

## 元数据服务

- **NeoDB**（https://neodb.social）：中文书目元数据与封面。本项目仅通过其公开 API 查询 ISBN / 关键词，不批量抓取。
- **Open Library**（https://openlibrary.org）：由 Internet Archive 维护的开放图书馆目录。书目数据来自其公开 API。
- **Google Books API**（https://developers.google.com/books）：补充书目元数据与封面；用户可选择配置自己的 API Key。

书目元数据的版权归各来源与原出版方所有；本项目仅按公开接口查询并在本地展示，供家庭个人藏书管理使用。

## 开源组件与字体

| 组件 | 许可 | 用途 |
| --- | --- | --- |
| Electron | MIT | 桌面应用运行时与安装包 |
| React / React DOM | MIT | 前端界面 |
| Vite | MIT | 前端构建 |
| Express | MIT | 本地 REST 服务 |
| lucide-react / Lucide | ISC | 界面图标 |
| @zxing/browser / @zxing/library | Apache-2.0 | 摄像头条形码解码 |
| Noto Serif SC / Noto Sans SC（经 @fontsource 打包） | SIL Open Font License 1.1 | 离线中文字体 |
| Playwright（playwright-core） | Apache-2.0 | 端到端验收测试（开发依赖） |
| electron-builder | MIT | Windows NSIS 安装包构建 |

各依赖的完整许可文本随 `node_modules` 分发；安装包内同时包含 Electron 与 Chromium 的许可声明文件（`LICENSE.electron.txt`、`LICENSES.chromium.html`）。

## 示例内容

- 示例书房中的 9 本书为真实存在的图书，其书名、作者、出版社等事实性书目信息用于功能演示；示例简介为概括性文字，示例封面由本项目程序绘制，并非原书封面。
- 示例阅读记录、读者、读后感、笔记与摘抄均为虚构演示内容，不代表任何真实个人。
- v1.1.0 新增的购置档案与藏书盘点、亲子共读陪伴时长口径、限期计划/待读队列/周期目标、成长档案与家长手记、周期复盘闭环为结合家庭实际阅读流程的自主设计。
- 图标、界面设计与 SVG 封面绘制代码均为本项目原创。
