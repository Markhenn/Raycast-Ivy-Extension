#!/bin/sh
# Stands in for a binary that dies on SIGTRAP, which is what the hardened runtime plus the App
# Store sandbox do to Ivy when it is reached through a symlink (CLAUDE.md; measured by hand on
# 2026-11-30: code null, signal "SIGTRAP", empty stdout and stderr).
#
# The adapter never sees Ivy on that path — it sees Node's error object — so the test spawns this
# instead. Spawning the real Ivy through a symlink files a crash report with macOS every run.
kill -TRAP $$
