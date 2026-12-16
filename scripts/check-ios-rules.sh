#!/usr/bin/env bash
# Kömätningens regler (ios/App/App/QueueDetectRules.swift) mot ios/RulesCheck/main.swift. -Onone: assert körs.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/rules-check"
xcrun swiftc -Onone -o "$out" ios/App/App/QueueDetectRules.swift ios/RulesCheck/main.swift
"$out"
