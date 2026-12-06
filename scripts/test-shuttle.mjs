import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const projectRoot = process.cwd();
const outDir = path.join(projectRoot, ".next", "cache", "shuttle-unit-test");

// 실제 TypeScript 모듈(src/lib/shuttle.ts)을 컴파일하여 직접 검증
fs.rmSync(outDir, { recursive: true, force: true });
execFileSync(
  path.join(projectRoot, "node_modules", ".bin", "tsc"),
  [
    "src/lib/shuttle.ts",
    "--module",
    "commonjs",
    "--moduleResolution",
    "node",
    "--resolveJsonModule",
    "--esModuleInterop",
    "--target",
    "es2022",
    "--skipLibCheck",
    "--outDir",
    outDir,
  ],
  { cwd: projectRoot, stdio: "inherit" }
);

const require = createRequire(import.meta.url);
const shuttle = require(path.join(outDir, "lib", "shuttle.js"));

test("shuttleSchedule.json이 Zod 스키마 및 오름차순 무결성을 만족한다", () => {
  const data = shuttle.getValidatedShuttleSchedule();
  assert.equal(data.meta.timezone, "Asia/Seoul");

  for (const dayType of ["weekday", "weekend"]) {
    for (const dir of ["toCampus", "toStation"]) {
      const list = data.schedules[dayType][dir];
      assert.ok(list.length > 0, `${dayType}.${dir} 시간표가 비어 있습니다.`);
      for (let i = 1; i < list.length; i++) {
        const prev = shuttle.parseTimeToSeconds(list[i - 1].time);
        const curr = shuttle.parseTimeToSeconds(list[i].time);
        assert.ok(
          curr > prev,
          `${dayType}.${dir} 시간표가 엄격한 오름차순이 아닙니다: ${list[i - 1].time} -> ${list[i].time}`
        );
      }
    }
  }
});

test("평일 등교 피크(08:27 KST)에는 peak 상태와 다음 셔틀(08:30)을 계산한다", () => {
  const now = shuttle.createKstSimulatedDate("08:27", "weekday", 0);
  const snap = shuttle.getShuttleCountdown("toCampus", now);
  assert.equal(snap.dayType, "weekday");
  assert.equal(snap.phase, "peak");
  assert.equal(snap.nextDeparture?.time, "08:30");
  assert.equal(snap.countdownDisplay, "3분 0초");
  assert.equal(snap.taxiRecommended, true);
});

test("평일 일반 주간(14:04 KST)에는 operating 상태를 반환한다", () => {
  const now = shuttle.createKstSimulatedDate("14:04", "weekday", 30);
  const snap = shuttle.getShuttleCountdown("toCampus", now);
  assert.equal(snap.phase, "operating");
  assert.equal(snap.nextDeparture?.time, "14:10");
  assert.equal(snap.countdownDisplay, "5분 30초");
  assert.equal(snap.taxiRecommended, false);
});

test("평일 하교 피크(17:34 KST, 셔틀콕→한대앞역)에는 peak 상태를 반환한다", () => {
  const now = shuttle.createKstSimulatedDate("17:34", "weekday", 0);
  const snap = shuttle.getShuttleCountdown("toStation", now);
  assert.equal(snap.phase, "peak");
  assert.equal(snap.nextDeparture?.time, "17:36");
  assert.equal(snap.countdownDisplay, "2분 0초");
  assert.equal(snap.taxiRecommended, true);
});

test("평일 막차 직전(22:57 KST, 셔틀콕→한대앞역)에는 last_bus_soon 상태를 반환한다", () => {
  const now = shuttle.createKstSimulatedDate("22:57", "weekday", 0);
  const snap = shuttle.getShuttleCountdown("toStation", now);
  assert.equal(snap.phase, "last_bus_soon");
  assert.equal(snap.nextDeparture?.time, "23:00");
  assert.equal(snap.countdownDisplay, "3분 0초");
  assert.equal(snap.taxiRecommended, true);
});

test("야간 막차 종료 후(23:25 KST)에는 ended 상태와 택시 동승 추천을 반환한다", () => {
  const now = shuttle.createKstSimulatedDate("23:25", "weekday", 0);
  const snap = shuttle.getShuttleCountdown("toStation", now);
  assert.equal(snap.phase, "ended");
  assert.equal(snap.nextDeparture, null);
  assert.equal(snap.countdownDisplay, "운행 종료");
  assert.equal(snap.taxiRecommended, true);
});

test("새벽 첫차 전(02:38 KST)에는 before_first 상태와 첫차 카운트다운을 반환한다", () => {
  const now = shuttle.createKstSimulatedDate("02:38", "weekday", 0);
  const snap = shuttle.getShuttleCountdown("toCampus", now);
  assert.equal(snap.phase, "before_first");
  assert.equal(snap.nextDeparture?.time, "08:00");
  assert.equal(snap.countdownDisplay, "5시간 22분 0초");
  assert.equal(snap.taxiRecommended, true);
});

test("주말(토요일 14:08 KST)에는 weekend 순환 시간표를 자동 선택한다", () => {
  const now = shuttle.createKstSimulatedDate("14:08", "weekend", 0);
  const snap = shuttle.getShuttleCountdown("toCampus", now);
  assert.equal(snap.dayType, "weekend");
  assert.equal(snap.phase, "operating");
  assert.equal(snap.nextDeparture?.time, "14:30");
  assert.equal(snap.nextDeparture?.busType, "C");
  assert.equal(snap.countdownDisplay, "22분 0초");
});
