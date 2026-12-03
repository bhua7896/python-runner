---
name: python-runner
description: Run Python scripts, snippets, and modules in local or sandboxed workspaces, including Codex and OpenHanako. Use for 运行 Python / 执行 .py, checking interpreter and package mismatches, creating a project venv, using pip, and preserving output and exit status. Uses an existing project interpreter or a Python executable selected by the caller.
---

# Python Runner

用 [scripts/python-runner.mjs](scripts/python-runner.mjs) 在当前会话的默认沙盒内调用已有解释器。runner 依赖 Node.js 自带模块，无需 npm 安装，也不下载 Python。Python 版本由项目要求或用户指定的解释器决定。

## 运行与排查

将示例中的 `<runner>` 换成技能目录内脚本的绝对路径。命令工具的工作目录设为已授权的项目根目录，子进程的工作目录可用 `--cwd` 指定。普通执行用一次性命令，避免无故套 shell 管道或重定向。

~~~text
node "<runner>" doctor
node "<runner>" --cwd "subproject" run "脚本.py" "参数 含空格"
node "<runner>" code "print('你好')"
node "<runner>" module unittest
node "<runner>" pip show package-name
node "<runner>" --python "<python-executable>" doctor
~~~

- 选择顺序是 `--python`、从 `--cwd` 到工作区根之间最近的 `.venv`、已激活的 `VIRTUAL_ENV`、`PATH`。默认工作区是调用 runner 的目录。可用 `--workspace` 指定边界，`--cwd` 须在边界内。项目声明了版本或依赖时，先核对 `doctor` 和项目配置。
- runner 保留标准输出、错误输出和退出码。工具界面可能合并两条输出流。遇到多行代码或复杂引号时，用 `run` 执行工作区里的脚本文件。
- `pip` 子命令调用所选解释器的 `-m pip`。用 `pip --version` 和实际导入区分解释器选错、依赖缺失和导入名差异。回退到 `PATH` 时，常见查询仍可运行，安装等其他操作要求虚拟环境。用户明确指定目标解释器时，将 `--python` 放到 `pip` 子命令前。
- 项目用 uv 或其他工具锁定依赖时，沿用项目流程，再让 runner 直接使用生成的解释器。执行安装前先核对项目依赖和本次授权。

## 创建环境

~~~text
node "<runner>" init
node "<runner>" --python "<base-python-executable>" init "subproject/.venv"
node "<runner>" init --without-pip
node "<runner>" pip install --no-index --no-deps "wheelhouse/example.whl"
~~~

`init` 使用现有基础解释器，默认在工作目录创建 `.venv`，并保留已有环境。缺少 pip 时，使用解释器自带的离线引导组件。在 Windows 上，标准 CPython 自带 wheel 时直接从该文件引导 pip，省去 `ensurepip` 向沙盒临时目录复制 wheel 的步骤。发行版缺少 `venv` 或引导组件时，保留错误输出，再选择项目已有环境或提供该功能的解释器。已有环境缺 pip 时，可对同一路径再次执行 `init`。

联网安装按本次任务的授权和宿主沙盒规则执行。离线安装可使用用户或项目提供的 wheel 与 `--no-index`，随后检查退出码和实际导入。OpenHanako 的 Windows 沙盒仍可能限制 pip 的临时目录操作，尤其是源码构建。已有 wheel 优先。

## OpenHanako

在项目根目录会话使用工作区技能。OpenHanako 从当前工作区查找 `.agents/skills`。子目录会话可回到根目录，或按实际技能路径调用 runner。用普通的一次性命令调用 `node`，保持默认沙盒。runner 把工作目录和参数直接传给 Python 子进程。

宿主缺少 Node.js 时，可以用现有进程工具直接调用已确认的项目 Python 路径，pip 继续用该解释器的 `-m pip`。必须用 PowerShell 包装时，在 Python 命令之后加 `exit $LASTEXITCODE`。

运行外部脚本前检查其必要副作用，写入目标限于用户授权的工作区。宿主沙盒负责隔离与审批。
