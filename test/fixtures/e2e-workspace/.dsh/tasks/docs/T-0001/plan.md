# 方案

## 已产出的思路
Call task_create, then task_list/task_view, then task_update.

## 选定方案
Exercise the tool path and verify `.dsh/tasks/board.json`.

## 备选与取舍
Direct API call is deferred until the client is built.

## 交互逻辑
Create -> list -> view -> append progress -> review.

## 关键决策
Keep the test task in the current Workspace, then remove `.dsh/tasks`.

## 未决问题
- [ ] Client panel rendering is not verified yet.
