# Python Runner

Python Runner 是一个面向 Codex、OpenHanako 和普通终端的 Python 运行工具。它可以选择项目环境，运行脚本、短代码和模块，并保留标准输出、标准错误及退出码。需要 Node.js 和本机已有的 Python，无需安装 npm 包。

## 快速开始

在项目根目录运行以下命令。使用 Codex 或 OpenHanako 时，从同一目录打开会话，让宿主发现 [技能说明](SKILL.md)。

~~~sh
git clone --depth 1 https://github.com/bhua7896/python-runner.git .agents/skills/python-runner
node .agents/skills/python-runner/scripts/python-runner.mjs doctor
node .agents/skills/python-runner/scripts/python-runner.mjs code "print('你好，Python')"
~~~

单独使用 CLI 时，可以把仓库克隆到任意目录，从项目目录调用 [runner 脚本](scripts/python-runner.mjs) 的绝对路径。

## 常用操作

| 命令 | 用途 |
| --- | --- |
| `doctor` | 显示解释器路径、Python 版本、环境和工作目录 |
| `run SCRIPT [ARG ...]` | 运行项目脚本并传入参数 |
| `code SOURCE [ARG ...]` | 执行短代码 |
| `module NAME [ARG ...]` | 通过 `python -m` 运行模块 |
| `pip [ARG ...]` | 通过所选解释器调用 pip |
| `init [DIR] [--without-pip]` | 用已安装的 Python 离线创建虚拟环境，默认在当前工作目录创建 `.venv` |

将 `--cwd` 或 `--python` 放在子命令之前。runner 优先使用显式指定的解释器，否则从子进程的工作目录开始，在工作区内向上查找最近的 `.venv`，再尝试已激活的 `VIRTUAL_ENV` 和 `PATH`。

~~~sh
node .agents/skills/python-runner/scripts/python-runner.mjs --cwd src run example.py "参数 含空格"
node .agents/skills/python-runner/scripts/python-runner.mjs init
node .agents/skills/python-runner/scripts/python-runner.mjs pip --version
~~~

`init` 会使用当前解释器发行版提供的虚拟环境和 pip 引导功能。已有环境会保留。已有项目若使用 uv 或其他工具锁定依赖，继续用项目指定的方式管理环境。

## 沙盒兼容性

runner 按宿主的权限运行。在 OpenHanako 中，用默认沙盒的一次性命令调用 `node`，并把会话设在项目根目录。Windows 的 OpenHanako 原生沙盒仍可能报告 pip 临时目录清理警告，源码包构建也可能受沙盒限制。

已在 Windows 的 Codex 默认沙盒和 OpenHanako 原生沙盒中验证 Python 3.10.6 和 3.14.5，覆盖中文路径、UTF-8 文件、退出码及本地 wheel 安装。Linux 和 macOS 尚未实测。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。
