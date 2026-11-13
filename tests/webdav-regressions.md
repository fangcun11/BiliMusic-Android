# Android WebDAV 回归检查

```powershell
node --experimental-vm-modules --test tests/webdavWeb.test.mjs tests/webdavElectron.test.mjs
./android/gradlew.bat -p android :app:testDebugUnitTest
```

- 前端覆盖 Android 原生传输选择、普通浏览器回退、UTF-8 Basic 认证、207 成功、401/403/500 失败、MKCOL、JSON/ETag 读写及 412 冲突。
- 原生客户端覆盖没有 CORS 响应头的 PROPFIND、自定义方法及请求体、条件写入、服务器状态保留、跨来源重定向时移除认证头。
- v1.0.4 release 已在 Android 14 模拟器的设置页执行真实坚果云连接测试：原生 PROPFIND 返回 207，界面显示“连接成功”。测试拦截自动同步配置事件，并在原生调用前禁止写入方法，未向真实账号写入同步数据；测试后清除了模拟器中的配置。
- v1.0.5 增加 Android/浏览器与 Electron 的首次同步回归：父目录不存在导致 GET 409 时，先 MKCOL 再重读；目录创建失败时保留错误状态并停止写入，持续 409 不会被视为空资料库。
- v1.0.5 release 在真实坚果云账号上验证了 GET 409 → MKCOL 201 → GET 404 → PUT 201 的首次同步，以及云端下载、GET 200 → 条件 PUT 204 的再次同步。测试前确认应用目录不存在；结束后按测试内容和 ETag 校验，再删除测试文件，保留就绪的应用目录。另一个空的顶层测试目录被服务端拒绝 DELETE/MOVE（403），需通过坚果云客户端清理。

不要把真实账号、应用密码、认证头或目录内容写入测试源码及日志。
