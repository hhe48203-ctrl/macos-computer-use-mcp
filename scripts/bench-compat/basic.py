#!/usr/bin/env python3
"""Run the pinned Basic setup, scripted solution, and evaluator against our fixture host."""

import asyncio
import importlib.util
import json
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace


TASK_ROOT = Path(__file__).resolve().parents[2] / "tests/fixtures/cua-compat/basic"


def install_task_api():
    """These source fixtures only need decorators, task records and four action records."""
    bench = ModuleType("cua_bench")
    bench.Task = SimpleNamespace
    bench.DesktopSession = object
    for name in ("tasks_config", "setup_task", "solve_task", "evaluate_task"):
        setattr(bench, name, lambda **_: lambda fn: fn)

    def action_factory(kind):
        return lambda **fields: dict(kind=kind, **fields)

    for name in ("DragAction", "KeyAction", "RightClickAction", "TypeAction"):
        setattr(bench, name, action_factory(name))
    images = ModuleType("cua_bench.images")
    images.image = lambda name: name
    sys.modules[bench.__name__] = bench
    sys.modules[images.__name__] = images


def load_task(directory):
    spec = importlib.util.spec_from_file_location("fixture_task", directory / "main.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FixtureSession:
    def request(self, method, **params):
        print(json.dumps(dict(method=method, **params)), flush=True)
        line = sys.stdin.readline()
        if not line:
            raise RuntimeError("Fixture runner closed its command stream")
        response = json.loads(line)
        if "error" in response:
            raise RuntimeError(response["error"])
        return response["result"]

    async def launch_window(self, **params):
        self.request("launch", **params)
        return 1  # Upstream treats this as an opaque fixture handle.

    async def execute_javascript(self, pid, source):
        assert pid == 1
        return self.request("read", source=source)

    async def execute_action(self, action):
        self.request("action", action=action)

    async def click_element(self, pid, selector):
        assert pid == 1
        self.request("click", selector=selector)


async def run(task_name, index):
    module = load_task(TASK_ROOT / task_name)
    task = module.load()[index]
    session = FixtureSession()
    await module.start(task, session)
    solve_error = None
    try:
        await module.solve(task, session)
    except RuntimeError as error:
        solve_error = str(error)
    score = await module.evaluate(task, session)
    print(json.dumps(dict(score=score, solve_error=solve_error)), flush=True)


if __name__ == "__main__":
    install_task_api()
    if sys.argv[1:] == ["--list"]:
        print(json.dumps([
            dict(task=directory.name, variant=index, description=task.description)
            for directory in sorted(TASK_ROOT.iterdir()) if (directory / "main.py").is_file()
            for index, task in enumerate(load_task(directory).load())
        ]))
    elif len(sys.argv) == 3 and (TASK_ROOT / sys.argv[1]).parent == TASK_ROOT:
        asyncio.run(run(sys.argv[1], int(sys.argv[2])))
    else:
        sys.exit("Pass --list or a task name and a zero-based variant index")
