# 笔记1
## 完整导入清单（按功能分类）

* **基础/编码**：`sys`、`os`、`re`、`json`、`base64`、`html`、`time`
* **网络与协议**：`urllib.request`、`urllib.error`、`urllib.parse`、`http.cookiejar`、`ssl`
* **压缩**：`gzip`、`zlib`
* **服务与并发**：`http.server`（`BaseHTTPRequestHandler`、`ThreadingHTTPServer`）、`threading`、`concurrent.futures`（`ThreadPoolExecutor`）
* **CLI**：`argparse`

## 放到“轻量纯 Python 环境”里，真正要盯的 3 个点

1. **并发与线程实现**：`ThreadingHTTPServer` + `ThreadPoolExecutor` 都是标准库自带，但极简/受限运行时（如部分阉割版嵌入式 Python 或 `gevent` 猴补丁环境）偶尔会对线程数或 `ssl` 握手做限制。
2. **标准库裁剪项**：`ssl`、`gzip`、`zlib`、`http.cookiejar` 最容易在精简包里被砍掉；缺任意一个都会在抓源或解压阶段直接炸。
3. **证书与回环网络**：没有 `requests`/`certifi`，全靠系统 CA 证书链；另外轻量容器/沙盒里若禁 `127.0.0.1` 监听或无根证书，服务能起但拉不到源。

验证：100%python标准库不用装任何 `pip` 包，能跑通标准库 HTTPS + 多线程的环境就能直接拉起来。
