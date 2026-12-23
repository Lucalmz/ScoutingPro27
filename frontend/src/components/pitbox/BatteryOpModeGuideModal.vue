<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import LiquidModal from '@/components/common/LiquidModal.vue'
import { triggerFileDownload } from '@/utils/offlineSync'

defineProps<{
  open: boolean
  triggerEl?: HTMLElement | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const { t } = useI18n()

const codeTab = ref<'pit' | 'match'>('pit')
const copiedTarget = ref<'code' | 'adb' | null>(null)
let copyResetTimer: ReturnType<typeof setTimeout> | null = null

const PIT_SELF_CHECK_OPMODE_CODE = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.external.navigation.VoltageUnit;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.io.PrintWriter;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Pit Battery Self-Check OpMode (Zero Extra Hardware).
 * Measures OCV + DCIR via REV Hub sensors and appends CSV rows to:
 *   /sdcard/FIRST/battery_logs/battery_check_log.csv
 */
@TeleOp(name = "Battery Self-Check (CSV Log)", group = "PitTools")
public class BatterySelfCheckOpMode extends LinearOpMode {
    // Update motor names to match motors that can spin safely when the robot is lifted.
    private static final String[] LOAD_MOTOR_NAMES = {
        "frontLeft", "frontRight", "backLeft", "backRight"
    };
    private static final double LOAD_POWER = 0.60;
    private static final String[] BATTERY_LABELS = {
        "BAT-01", "BAT-02", "BAT-03", "BAT-04", "BAT-05", "BAT-06",
        "BAT-07", "BAT-08", "BAT-09", "BAT-10", "BAT-11", "BAT-12"
    };

    @Override
    public void runOpMode() {
        List<LynxModule> hubs = hardwareMap.getAll(LynxModule.class);
        List<DcMotor> loadMotors = new ArrayList<>();
        for (String name : LOAD_MOTOR_NAMES) {
            DcMotor m = hardwareMap.tryGet(DcMotor.class, name);
            if (m != null) {
                m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
                loadMotors.add(m);
            }
        }

        int labelIdx = 0;
        boolean prevLeft = false;
        boolean prevRight = false;
        boolean prevA = false;
        String lastResult = "Press A (with wheels lifted) to measure & log";

        telemetry.addLine("Ready: D-Pad Left/Right = select label, A = run 2.5s check");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            boolean left = gamepad1.dpad_left;
            boolean right = gamepad1.dpad_right;
            boolean aPressed = gamepad1.a;

            if (left && !prevLeft) {
                labelIdx = (labelIdx - 1 + BATTERY_LABELS.length) % BATTERY_LABELS.length;
            }
            if (right && !prevRight) {
                labelIdx = (labelIdx + 1) % BATTERY_LABELS.length;
            }

            if (aPressed && !prevA) {
                if (loadMotors.isEmpty()) {
                    lastResult = "ERROR: No motors matched LOAD_MOTOR_NAMES";
                } else {
                    lastResult = runCheckAndLog(BATTERY_LABELS[labelIdx], hubs, loadMotors);
                }
            }

            prevLeft = left;
            prevRight = right;
            prevA = aPressed;

            telemetry.addData("Selected Battery", BATTERY_LABELS[labelIdx]);
            telemetry.addData("Live Voltage", "%.2f V", readBusVoltage(hubs));
            telemetry.addData("Live Total Current", "%.2f A", readTotalCurrent(hubs));
            telemetry.addData("Matched Load Motors", loadMotors.size());
            telemetry.addLine("--------------------------------");
            telemetry.addLine(lastResult);
            telemetry.update();
            sleep(40);
        }
    }

    private String runCheckAndLog(String label, List<LynxModule> hubs, List<DcMotor> motors) {
        double idleVSum = 0.0;
        double idleISum = 0.0;
        int idleSamples = 20;

        for (int i = 0; i < idleSamples && opModeIsActive(); i++) {
            idleVSum += readBusVoltage(hubs);
            idleISum += readTotalCurrent(hubs);
            sleep(50);
        }
        double ocvV = idleVSum / idleSamples;
        double idleA = idleISum / idleSamples;

        double loadVSum = 0.0;
        double loadISum = 0.0;
        double minV = ocvV;
        int loadSamples = 24;

        try {
            for (DcMotor m : motors) {
                m.setPower(LOAD_POWER);
            }
            // Skip 300ms motor inrush spike before steady-state sampling
            sleep(300);

            int actualCount = 0;
            for (int i = 0; i < loadSamples && opModeIsActive(); i++) {
                double v = readBusVoltage(hubs);
                double curr = readTotalCurrent(hubs);
                loadVSum += v;
                loadISum += curr;
                if (v < minV) minV = v;
                actualCount++;
                sleep(50);
            }
            if (actualCount == 0) return "Aborted";

            double loadedV = loadVSum / actualCount;
            double loadA = loadISum / actualCount;
            double deltaI = loadA - idleA;
            double dcirMOhm = deltaI >= 0.5 ? ((ocvV - loadedV) / deltaI) * 1000.0 : -1.0;
            double pred18AV = dcirMOhm >= 0 ? ocvV - 18.0 * (dcirMOhm / 1000.0) : -1.0;

            boolean saved = appendCsvRow(label, ocvV, idleA, loadedV, loadA, deltaI, dcirMOhm, pred18AV, minV);
            return String.format(Locale.US,
                "%s | OCV=%.2fV Load=%.2fV dI=%.2fA | DCIR=%.1fmOhm 18A->%.2fV | CSV=%s",
                label, ocvV, loadedV, deltaI, dcirMOhm, pred18AV, saved ? "OK" : "ERR");
        } finally {
            for (DcMotor m : motors) {
                m.setPower(0.0);
            }
        }
    }

    private double readBusVoltage(List<LynxModule> hubs) {
        if (hubs.isEmpty()) return 0.0;
        double sum = 0.0;
        for (LynxModule hub : hubs) {
            sum += hub.getInputVoltage(VoltageUnit.VOLTS);
        }
        return sum / hubs.size();
    }

    private double readTotalCurrent(List<LynxModule> hubs) {
        double sum = 0.0;
        for (LynxModule hub : hubs) {
            sum += hub.getCurrent(CurrentUnit.AMPS);
        }
        return sum;
    }

    private boolean appendCsvRow(
        String label, double ocvV, double idleA, double loadedV,
        double loadA, double deltaI, double dcirMOhm, double pred18AV, double minV
    ) {
        File dir = new File(AppUtil.FIRST_FOLDER, "battery_logs");
        if (!dir.exists() && !dir.mkdirs()) return false;
        File csv = new File(dir, "battery_check_log.csv");
        boolean writeHeader = !csv.exists() || csv.length() == 0;
        String ts = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date());

        try (PrintWriter out = new PrintWriter(new FileWriter(csv, true))) {
            if (writeHeader) {
                out.println("timestamp,battery_label,ocv_v,idle_a,loaded_v,load_a,delta_i_a,dcir_mohm,pred_18a_v,min_v");
            }
            out.printf(Locale.US,
                "%s,%s,%.2f,%.2f,%.2f,%.2f,%.2f,%.1f,%.2f,%.2f%n",
                ts, label, ocvV, idleA, loadedV, loadA, deltaI, dcirMOhm, pred18AV, minV);
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}`

const MATCH_LOGGER_SNIPPET_CODE = `// Drop this helper into TeamCode and call sample() inside your TeleOp loop,
// then call saveMatchLog("Q12") at the end of runOpMode().
package org.firstinspires.ftc.teamcode;

import com.qualcomm.hardware.lynx.LynxModule;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.external.navigation.VoltageUnit;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.io.PrintWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public class MatchBatteryLogger {
    private double minVoltageV = 99.0;
    private double maxCurrentA = 0.0;
    private int sagCountBelow10_5V = 0;

    public void sample(List<LynxModule> hubs) {
        if (hubs == null || hubs.isEmpty()) return;
        double vSum = 0.0;
        double iSum = 0.0;
        for (LynxModule hub : hubs) {
            vSum += hub.getInputVoltage(VoltageUnit.VOLTS);
            iSum += hub.getCurrent(CurrentUnit.AMPS);
        }
        double v = vSum / hubs.size();
        if (v > 0.0 && v < minVoltageV) minVoltageV = v;
        if (iSum > maxCurrentA) maxCurrentA = iSum;
        if (v > 0.0 && v < 10.5) sagCountBelow10_5V++;
    }

    public boolean saveMatchLog(String matchBadge) {
        if (minVoltageV > 50.0) return false;
        File dir = new File(AppUtil.FIRST_FOLDER, "battery_logs");
        if (!dir.exists() && !dir.mkdirs()) return false;
        File csv = new File(dir, "match_battery_log.csv");
        boolean writeHeader = !csv.exists() || csv.length() == 0;
        String ts = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date());

        try (PrintWriter out = new PrintWriter(new FileWriter(csv, true))) {
            if (writeHeader) {
                out.println("timestamp,match_badge,min_v,max_current_a,sag_count_below_10_5v");
            }
            out.printf(Locale.US, "%s,%s,%.2f,%.2f,%d%n",
                ts, matchBadge, minVoltageV, maxCurrentA, sagCountBelow10_5V);
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}`

const ADB_COMMANDS = `# 1. Connect via Control Hub Wi-Fi (skip if using USB-C cable)
adb connect 192.168.43.1:5555

# 2. Pull the custom battery_logs folder to your computer
adb pull /sdcard/FIRST/battery_logs ./battery_logs

# 3. Quick check of the latest rows directly in terminal
adb shell tail -n 10 /sdcard/FIRST/battery_logs/battery_check_log.csv`

const activeCode = computed(() =>
  codeTab.value === 'pit' ? PIT_SELF_CHECK_OPMODE_CODE : MATCH_LOGGER_SNIPPET_CODE
)

const activeFileName = computed(() =>
  codeTab.value === 'pit' ? 'BatterySelfCheckOpMode.java' : 'MatchBatteryLogger.java'
)

async function copyText(text: string, target: 'code' | 'adb') {
  let ok = false
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      ok = false
    }
  }
  if (!ok && typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      ok = document.execCommand('copy')
      document.body.removeChild(ta)
    } catch {
      ok = false
    }
  }
  if (ok) {
    copiedTarget.value = target
    if (copyResetTimer) clearTimeout(copyResetTimer)
    copyResetTimer = setTimeout(() => {
      copiedTarget.value = null
      copyResetTimer = null
    }, 2000)
  }
}

function downloadActiveJava() {
  triggerFileDownload(activeFileName.value, activeCode.value, 'text/x-java-source')
}

onBeforeUnmount(() => {
  if (copyResetTimer) {
    clearTimeout(copyResetTimer)
    copyResetTimer = null
  }
})
</script>

<template>
  <LiquidModal
    :open="open"
    size="large"
    overlay-class="guide-modal-overlay"
    card-class="guide-modal-card"
    max-width="720px"
    :z-index="1200"
    border-radius="16px"
    :trigger-el="triggerEl"
    :disable-teleport-in-test="true"
    @close="emit('close')"
  >
    <div class="guide-modal-shell" data-testid="battery-opmode-guide-modal">
      <header class="guide-modal-header" data-bloom-item>
        <div class="guide-title-wrap">
          <span class="material-icons guide-title-icon">terminal</span>
          <div>
            <h3 class="guide-title">{{ t('pitbox.guide_title') }}</h3>
            <p class="guide-subtitle">{{ t('pitbox.guide_subtitle') }}</p>
          </div>
        </div>
        <button
          type="button"
          class="guide-close-btn"
          data-testid="opmode-guide-close-btn"
          :aria-label="t('common.close')"
          @click="emit('close')"
        >
          <span class="material-icons">close</span>
        </button>
      </header>

      <div class="guide-modal-body">
        <!-- Step 1: OpMode Code -->
        <section class="guide-step-card" data-bloom-item>
          <h4 class="guide-step-title">{{ t('pitbox.guide_step1_title') }}</h4>
          <p class="guide-step-desc">{{ t('pitbox.guide_step1_desc') }}</p>
          <div class="guide-safety-banner">
            <span class="material-icons">warning</span>
            <span>{{ t('pitbox.guide_safety_note') }}</span>
          </div>

          <div class="guide-code-toolbar">
            <div class="guide-code-tabs">
              <button
                type="button"
                class="guide-tab-btn"
                :class="{ active: codeTab === 'pit' }"
                data-testid="guide-tab-pit"
                @click="codeTab = 'pit'"
              >
                {{ t('pitbox.guide_tab_pit_opmode') }}
              </button>
              <button
                type="button"
                class="guide-tab-btn"
                :class="{ active: codeTab === 'match' }"
                data-testid="guide-tab-match"
                @click="codeTab = 'match'"
              >
                {{ t('pitbox.guide_tab_match_snippet') }}
              </button>
            </div>
            <div class="guide-code-actions">
              <button
                type="button"
                class="guide-action-btn accent"
                data-testid="copy-opmode-code-btn"
                @click="copyText(activeCode, 'code')"
              >
                <span class="material-icons">{{ copiedTarget === 'code' ? 'check' : 'content_copy' }}</span>
                <span>{{ copiedTarget === 'code' ? t('pitbox.guide_copied') : t('pitbox.guide_copy_code') }}</span>
              </button>
              <button
                type="button"
                class="guide-action-btn"
                data-testid="download-opmode-java-btn"
                @click="downloadActiveJava"
              >
                <span class="material-icons">download</span>
                <span>{{ t('pitbox.guide_download_java') }}</span>
              </button>
            </div>
          </div>

          <pre class="guide-code-block" data-testid="guide-code-viewer"><code>{{ activeCode }}</code></pre>
        </section>

        <!-- Step 2: Pull Log to PC -->
        <section class="guide-step-card" data-bloom-item>
          <h4 class="guide-step-title">{{ t('pitbox.guide_step2_title') }}</h4>

          <div class="guide-method-box">
            <div class="guide-method-head">
              <strong>{{ t('pitbox.guide_method_adb_title') }}</strong>
              <button
                type="button"
                class="guide-action-btn"
                data-testid="copy-adb-cmd-btn"
                @click="copyText(ADB_COMMANDS, 'adb')"
              >
                <span class="material-icons">{{ copiedTarget === 'adb' ? 'check' : 'content_copy' }}</span>
                <span>{{ copiedTarget === 'adb' ? t('pitbox.guide_copied') : t('pitbox.guide_copy_cmd') }}</span>
              </button>
            </div>
            <p class="guide-step-desc">{{ t('pitbox.guide_method_adb_desc') }}</p>
            <pre class="guide-cmd-block"><code>{{ ADB_COMMANDS }}</code></pre>
          </div>

          <div class="guide-method-box">
            <strong>{{ t('pitbox.guide_method_usb_title') }}</strong>
            <p class="guide-step-desc">{{ t('pitbox.guide_method_usb_desc') }}</p>
          </div>
        </section>

        <!-- Step 3: Map CSV columns to Battery Manager -->
        <section class="guide-step-card" data-bloom-item>
          <h4 class="guide-step-title">{{ t('pitbox.guide_step3_title') }}</h4>
          <ul class="guide-map-list">
            <li>{{ t('pitbox.guide_map_ocv') }}</li>
            <li>{{ t('pitbox.guide_map_ir') }}</li>
            <li>{{ t('pitbox.guide_map_minv') }}</li>
          </ul>
        </section>
      </div>
    </div>
  </LiquidModal>
</template>

<style scoped>
:deep(.guide-modal-overlay) {
  position: fixed;
  inset: 0;
  background: rgba(8, 10, 14, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

:deep(.guide-modal-card) {
  width: 100%;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--foreground);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.guide-modal-shell {
  display: flex;
  flex-direction: column;
}

.guide-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 12px;
  border-bottom: 1px solid var(--border);
}

.guide-title-wrap {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.guide-title-icon {
  color: var(--primary);
  font-size: 22px;
  margin-top: 2px;
}

.guide-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--foreground);
}

.guide-subtitle {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted-foreground);
}

.guide-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 32px;
  block-size: 32px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--g-900);
  color: var(--muted-foreground);
  cursor: pointer;
  flex-shrink: 0;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out);
}

.guide-close-btn:hover {
  border-color: var(--primary);
  color: var(--foreground);
}

.guide-modal-body {
  padding: 14px 18px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-block-size: min(76vh, 680px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.guide-step-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 10px;
  background: var(--g-900);
  border: 1px solid var(--border);
}

.guide-step-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--foreground);
}

.guide-step-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted-foreground);
}

.guide-safety-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
  font-size: 12px;
  font-weight: 600;
}

.guide-safety-banner .material-icons {
  font-size: 17px;
  flex-shrink: 0;
}

.guide-code-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.guide-code-tabs,
.guide-code-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.guide-tab-btn,
.guide-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-block-size: 30px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--g-850);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.guide-tab-btn.active,
.guide-action-btn.accent {
  border-color: var(--s-700);
  background: var(--s-900);
  color: var(--primary);
}

.guide-action-btn .material-icons {
  font-size: 14px;
}

.guide-code-block,
.guide-cmd-block {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--g-950);
  color: var(--foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
  overflow-x: auto;
}

.guide-code-block {
  max-block-size: 240px;
  overflow-y: auto;
}

.guide-method-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--g-950);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}

.guide-method-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.guide-map-list {
  margin: 0;
  padding-inline-start: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--muted-foreground);
}
</style>
