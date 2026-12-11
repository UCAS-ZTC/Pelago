# 参与贡献 Pelago

感谢你愿意帮助 Pelago 变得更好！无论是反馈问题、提出想法，还是提交代码，都非常欢迎。

## 反馈与讨论

- **Bug 与明确需求**：请使用 [Issues](https://github.com/UCAS-ZTC/Pelago/issues/new/choose) 中的表单提交。
- **使用疑问与开放想法**：请发到 [Discussions](https://github.com/UCAS-ZTC/Pelago/discussions)。
- **安全漏洞**：请勿公开提交，参见 [SECURITY.md](./SECURITY.md)。

## 本地运行

需要 Node.js `24+` 与 `pnpm`（可通过 `corepack enable` 启用）。首次安装会编译原生模块，Windows 需要 Visual Studio Build Tools，macOS 需要 Xcode Command Line Tools。

```bash
git clone https://github.com/UCAS-ZTC/Pelago.git
cd Pelago
pnpm install
pnpm dev
```

## 提交代码

1. Fork 本仓库并从 `main` 创建分支。
2. 保持改动聚焦：一个 Pull Request 只解决一件事。
3. 提交前至少运行与改动相关的类型检查：`pnpm tc:node`、`pnpm tc:web` 或 `pnpm tc:cli`。
4. 提交信息建议使用 `feat:` / `fix:` / `docs:` / `chore:` 等前缀，简要说明改动内容。
5. 涉及界面的改动，请在 Pull Request 中附上截图。

## 隐私守卫

仓库在推送前与 CI 中都会运行隐私扫描，拦截 API Key、私钥、URL 凭据与本机绝对路径。如果被拦截，请移除敏感内容后再提交；测试中需要的假密钥请使用明显的占位格式（如 `sk-test-...`）。

## 许可证

提交贡献即表示你同意你的代码以本仓库的 [MIT License](../LICENSE) 发布。
