package com.bear27570.app.util;

import java.io.File;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.function.IntConsumer;

/**
 * 局域网与公网双栈网络探测工具类。
 * 智能过滤回环网卡、虚拟网卡（WSL, VMware, VirtualBox, Docker, Hyper-V 等），
 * 提取宿主机真实的活动 Site-Local IPv4 与全球单播公网 IPv6 (2000::/3) 地址，
 * 赋能手机端与电脑间跨公网 P2P 及 HTTP 直连。
 */
public class NetworkUtil {

    public record NetworkInfo(
            String primaryIp,
            List<String> allIps,
            String primaryIpv6,
            List<String> allIpv6s
    ) {
        public NetworkInfo(String primaryIp, List<String> allIps) {
            this(primaryIp, allIps, null, Collections.emptyList());
        }
    }

    public static boolean isVirtualOrIgnoredInterface(NetworkInterface iface) {
        String name = (iface.getName() + " " + iface.getDisplayName()).toLowerCase();
        // 关键特例：Windows 移动热点 / Wi-Fi 直连网卡 (Microsoft Wi-Fi Direct Virtual Adapter)
        // 手机连接电脑热点时正依赖此网卡，绝对不能当作虚拟机网卡丢弃！
        if (name.contains("wi-fi direct") || name.contains("wifi direct") || name.contains("hostednetwork")) {
            return false;
        }
        if (iface.isVirtual()) return true;
        return name.contains("virtualbox") ||
               name.contains("vmware") ||
               name.contains("vbox") ||
               name.contains("docker") ||
               name.contains("wsl") ||
               name.contains("hyper-v") ||
               name.contains("vethernet") ||
               name.contains("loopback") ||
               name.contains("teredo") ||
               name.contains("isatap") ||
               name.contains("6to4") ||
               name.contains("pseudo") ||
               name.contains("meta") ||
               name.contains("mihomo") ||
               name.contains("wintun") ||
               name.contains("sing-tun") ||
               name.contains("clash") ||
               name.contains("flclash") ||
               name.contains("wireguard") ||
               name.contains("tailscale") ||
               name.contains("zerotier") ||
               name.contains("openvpn") ||
               name.contains("tap-") ||
               name.contains("tap0") ||
               name.contains("tun0");
    }

    /**
     * 校验是否为合法的公网全球单播 IPv6 地址 (Global Unicast Address, 2000::/3)
     */
    public static boolean isGlobalUnicastIpv6(InetAddress addr) {
        if (!(addr instanceof Inet6Address ip6)) return false;
        if (ip6.isLoopbackAddress() || ip6.isLinkLocalAddress() || ip6.isSiteLocalAddress() || ip6.isMulticastAddress() || ip6.isAnyLocalAddress()) {
            return false;
        }
        if (ip6.isIPv4CompatibleAddress()) return false;
        byte[] b = ip6.getAddress();
        if (b == null || b.length != 16) return false;

        // 全球单播前缀 2000::/3 (高 3 位为 001，第一字节在 0x20 到 0x3F 之间)
        int firstByte = b[0] & 0xFF;
        if (firstByte < 0x20 || firstByte > 0x3F) {
            return false;
        }

        // 排除文档保留段 2001:db8::/32
        if (b[0] == 0x20 && b[1] == 0x01 && (b[2] & 0xFF) == 0x0D && (b[3] & 0xFF) == 0xB8) {
            return false;
        }
        // 排除 Teredo 隧道 2001:0000::/32
        if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x00 && b[3] == 0x00) {
            return false;
        }
        // 排除 6to4 隧道 2002::/16
        if (b[0] == 0x20 && b[1] == 0x02) {
            return false;
        }

        return true;
    }

    /**
     * 提取干净的 IPv6 主机地址，安全剥离 Windows 特有的 %scope_id（如 %12、%eth0）
     */
    public static String getCleanIpv6HostAddress(InetAddress addr) {
        if (addr == null) return null;
        String ip = addr.getHostAddress();
        if (ip == null) return null;
        int pct = ip.indexOf('%');
        return pct >= 0 ? ip.substring(0, pct) : ip;
    }

    public static NetworkInfo getLanIpv4Info() {
        return getCompleteNetworkInfo();
    }

    public static NetworkInfo getCompleteNetworkInfo() {
        List<String> validIpv4s = new ArrayList<>();
        List<String> validIpv6s = new ArrayList<>();

        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces != null) {
                for (NetworkInterface iface : Collections.list(interfaces)) {
                    try {
                        if (!iface.isUp() || iface.isLoopback()) {
                            continue;
                        }
                        if (isVirtualOrIgnoredInterface(iface)) {
                            continue;
                        }
                        Enumeration<InetAddress> addrs = iface.getInetAddresses();
                        for (InetAddress addr : Collections.list(addrs)) {
                            if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                                String ip = addr.getHostAddress();
                                if (ip != null && !ip.startsWith("198.18.") && !ip.startsWith("198.19.") && !validIpv4s.contains(ip)) {
                                    validIpv4s.add(ip);
                                }
                            } else if (isGlobalUnicastIpv6(addr)) {
                                String cleanIp6 = getCleanIpv6HostAddress(addr);
                                if (cleanIp6 != null && !validIpv6s.contains(cleanIp6)) {
                                    validIpv6s.add(cleanIp6);
                                }
                            }
                        }
                    } catch (SocketException ignored) {}
                }
            }
        } catch (SocketException e) {
            System.err.println("[NetworkUtil] Error enumerating network interfaces: " + e.getMessage());
        }

        // 挑选首选 IPv4：
        String primaryIpv4 = "127.0.0.1";
        if (!validIpv4s.isEmpty()) {
            primaryIpv4 = validIpv4s.stream()
                    .filter(ip -> ip.startsWith("192.168.137."))
                    .findFirst()
                    .orElseGet(() -> validIpv4s.stream()
                            .filter(ip -> ip.startsWith("192.168.43."))
                            .findFirst()
                            .orElseGet(() -> validIpv4s.stream()
                                    .filter(ip -> ip.startsWith("172.20.10."))
                                    .findFirst()
                                    .orElseGet(() -> validIpv4s.stream()
                                            .filter(ip -> ip.startsWith("192.168."))
                                            .findFirst()
                                            .orElseGet(() -> validIpv4s.stream()
                                                    .filter(ip -> ip.startsWith("172."))
                                                    .findFirst()
                                                    .orElseGet(() -> validIpv4s.stream()
                                                            .filter(ip -> ip.startsWith("10."))
                                                            .findFirst()
                                                            .orElse(validIpv4s.get(0)))))));
        }

        // 挑选首选公网 IPv6：
        // 优先中国电信 240e / 联通 2408 / 移动 2409 或任何合法的 GUA
        String primaryIpv6 = null;
        if (!validIpv6s.isEmpty()) {
            primaryIpv6 = validIpv6s.stream()
                    .filter(ip -> ip.startsWith("240e:") || ip.startsWith("2408:") || ip.startsWith("2409:"))
                    .findFirst()
                    .orElse(validIpv6s.get(0));
        }

        return new NetworkInfo(primaryIpv4, validIpv4s, primaryIpv6, validIpv6s);
    }

    /**
     * 获取操作系统类型标识 ("windows", "macos", "linux", "unknown")
     */
    public static String getOsType() {
        String os = System.getProperty("os.name", "").toLowerCase();
        if (os.contains("win")) return "windows";
        if (os.contains("mac")) return "macos";
        if (os.contains("nix") || os.contains("nux") || os.contains("aix")) return "linux";
        return "unknown";
    }

    /**
     * 生成放行指定 TCP 端口的 Windows 防火墙标准命令行
     */
    public static String getFirewallCommand(int port) {
        return "netsh advfirewall firewall add rule name=\"ScoutingPro27 Inbound (" + port + ")\" dir=in action=allow protocol=TCP localport=" + port + " profile=any";
    }

    /**
     * 生成 macOS 终端排查与临时放行防火墙限制的标准命令行
     */
    public static String getMacFirewallCommand(int port) {
        return "sudo /usr/libexec/ApplicationFirewall/socketfilterfw --setglobalstate off";
    }

    private static final long FIREWALL_ALLOWED_CACHE_TTL_MS = 5_000L;
    private static final long NETSH_QUERY_TIMEOUT_MS = 3_000L;
    private static final long NETSH_WRITE_TIMEOUT_MS = 5_000L;

    private record CachedPortAllowed(boolean allowed, long checkedAtMs) {}
    private static final ConcurrentHashMap<Integer, CachedPortAllowed> FIREWALL_ALLOWED_CACHE =
            new ConcurrentHashMap<>();

    record CommandResult(int exitCode, byte[] output, boolean timedOut) {}

    static CommandResult runCommandWithTimeout(long timeoutMs, String... command) {
        Process proc = null;
        try {
            proc = new ProcessBuilder(command).redirectErrorStream(true).start();
            final Process started = proc;
            AtomicReference<byte[]> outRef = new AtomicReference<>(new byte[0]);
            // Why: Drain stdout/stderr concurrently on a daemon thread so full pipe buffers or hung netsh
            // calls never block the caller past timeoutMs.
            Thread reader = new Thread(() -> {
                try (var is = started.getInputStream()) {
                    outRef.set(is.readAllBytes());
                } catch (Exception ignored) {}
            }, "net-cmd-reader");
            reader.setDaemon(true);
            reader.start();

            boolean finished = proc.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                proc.destroyForcibly();
                reader.join(200L);
                return new CommandResult(-1, new byte[0], true);
            }
            reader.join(500L);
            return new CommandResult(proc.exitValue(), outRef.get(), false);
        } catch (Exception e) {
            if (proc != null) {
                proc.destroyForcibly();
            }
            return new CommandResult(-1, new byte[0], false);
        }
    }

    static boolean isInboundAllowRuleActiveInNetshOutput(byte[] rawOutput, String expectedJavaExe) {
        if (rawOutput == null || rawOutput.length == 0) {
            return false;
        }
        String normalizedExpected = expectedJavaExe == null ? "" : expectedJavaExe.trim().toLowerCase(Locale.ROOT);
        for (Charset cs : resolveWindowsConsoleCharsets()) {
            String unwrapped = unwrapNetshLines(new String(rawOutput, cs));
            if (hasActiveInboundAllowRule(unwrapped, normalizedExpected)) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasActiveInboundAllowRule(String unwrappedOutput, String normalizedExpectedJavaExe) {
        if (unwrappedOutput == null || unwrappedOutput.isBlank()) {
            return false;
        }
        boolean inRule = false;
        boolean enabled = false;
        boolean inbound = false;
        boolean allow = false;
        String program = "";

        String[] lines = unwrappedOutput.split("\\r?\\n");
        for (int i = 0; i <= lines.length; i++) {
            String line = i < lines.length ? lines[i].trim() : "";
            boolean isNewRuleHeader = line.startsWith("Rule Name:") || line.startsWith("规则名称:");
            if (line.isEmpty() || isNewRuleHeader) {
                if (inRule && enabled && inbound && allow) {
                    boolean programMatches = normalizedExpectedJavaExe.isEmpty()
                            || program.isEmpty()
                            || "any".equals(program)
                            || "任意".equals(program)
                            || "任何".equals(program)
                            || program.equals(normalizedExpectedJavaExe);
                    if (programMatches) {
                        return true;
                    }
                }
                if (isNewRuleHeader) {
                    inRule = true;
                    enabled = false;
                    inbound = false;
                    allow = false;
                    program = "";
                } else {
                    inRule = false;
                    enabled = false;
                    inbound = false;
                    allow = false;
                    program = "";
                }
                continue;
            }
            if (!inRule) {
                continue;
            }
            int colonIdx = line.indexOf(':');
            if (colonIdx <= 0) {
                continue;
            }
            String key = line.substring(0, colonIdx).trim().toLowerCase(Locale.ROOT);
            String val = line.substring(colonIdx + 1).trim().toLowerCase(Locale.ROOT);
            if ("enabled".equals(key) || "已启用".equals(key)) {
                enabled = "yes".equals(val) || "是".equals(val) || "true".equals(val);
            } else if ("direction".equals(key) || "方向".equals(key)) {
                inbound = "in".equals(val) || "入".equals(val) || "inbound".equals(val);
            } else if ("action".equals(key) || "操作".equals(key)) {
                allow = "allow".equals(val) || "允许".equals(val);
            } else if ("program".equals(key) || "程序".equals(key)) {
                program = val;
            }
        }
        return false;
    }

    static void invalidateFirewallPortCache(int port) {
        FIREWALL_ALLOWED_CACHE.remove(port);
    }

    /**
     * 检查当前 Windows 防火墙是否已存在针对指定 TCP 端口且已启用、指向当前 Java 进程的入站放行规则
     */
    public static boolean isWindowsFirewallPortAllowed(int port) {
        String os = System.getProperty("os.name", "").toLowerCase();
        if (!os.contains("win")) {
            return true;
        }
        long now = System.currentTimeMillis();
        CachedPortAllowed cached = FIREWALL_ALLOWED_CACHE.get(port);
        if (cached != null && now - cached.checkedAtMs < FIREWALL_ALLOWED_CACHE_TTL_MS) {
            return cached.allowed;
        }
        CommandResult res = runCommandWithTimeout(
                NETSH_QUERY_TIMEOUT_MS,
                "netsh", "advfirewall", "firewall", "show", "rule",
                "name=ScoutingPro27 Inbound (" + port + ")", "verbose"
        );
        boolean allowed = !res.timedOut && res.exitCode == 0
                && isInboundAllowRuleActiveInNetshOutput(res.output, resolveCurrentJavaExe());
        FIREWALL_ALLOWED_CACHE.put(port, new CachedPortAllowed(allowed, now));
        return allowed;
    }

    /**
     * 检查当前进程是否具备 Windows 管理员权限
     */
    public static boolean isCurrentProcessAdmin() {
        String os = System.getProperty("os.name", "").toLowerCase();
        if (!os.contains("win")) {
            return false;
        }
        CommandResult res = runCommandWithTimeout(NETSH_QUERY_TIMEOUT_MS, "net", "session");
        return !res.timedOut && res.exitCode == 0;
    }

    static String resolveCurrentJavaExe() {
        String cmd = ProcessHandle.current().info().command().orElse("");
        if (!cmd.isBlank()) {
            return cmd.replace("\"", "").trim();
        }
        String javaHome = System.getProperty("java.home", "");
        if (!javaHome.isBlank()) {
            File javaBin = new File(javaHome, "bin\\java.exe");
            if (javaBin.exists()) {
                return javaBin.getAbsolutePath().replace("\"", "").trim();
            }
        }
        return "";
    }

    public static boolean hasHeadlessArg(String[] args) {
        if (args == null) {
            return false;
        }
        for (String arg : args) {
            if (arg != null && "--headless".equals(arg.replace("\"", "").trim())) {
                return true;
            }
        }
        return false;
    }

    public static boolean shouldSkipFirewallCheck() {
        return shouldSkipFirewallCheck(null);
    }

    public static boolean shouldSkipFirewallCheck(String[] args) {
        return shouldSkipFirewallCheck(args, System::getenv, System::getProperty);
    }

    static boolean shouldSkipFirewallCheck(
            String[] args,
            Function<String, String> envLookup,
            Function<String, String> propLookup) {
        // Do NOT skip on --headless alone so normal headless launches preserve
        // standard Windows firewall setup; skip only on explicit test/automation flags.
        return isTrueFlag("ENABLE_TEST_CLEANUP", envLookup, propLookup)
                || isTrueFlag("SKIP_FIREWALL_CHECK", envLookup, propLookup);
    }

    private static boolean isTrueFlag(
            String key,
            Function<String, String> envLookup,
            Function<String, String> propLookup) {
        String envVal = envLookup != null ? envLookup.apply(key) : null;
        if (envVal != null && "true".equalsIgnoreCase(envVal.trim())) {
            return true;
        }
        String propVal = propLookup != null ? propLookup.apply(key) : null;
        return propVal != null && "true".equalsIgnoreCase(propVal.trim());
    }

    public static void ensureWindowsFirewallPort(int port) {
        ensureWindowsFirewallPort(port, NetworkUtil::applyWindowsFirewallPort);
    }

    static boolean ensureWindowsFirewallPort(int port, IntConsumer applyAction) {
        if (shouldSkipFirewallCheck()) {
            System.out.println("[Firewall] Skip guard active (ENABLE_TEST_CLEANUP / SKIP_FIREWALL_CHECK); skipping Windows firewall check for port " + port);
            return false;
        }
        applyAction.accept(port);
        return true;
    }

    private static void applyWindowsFirewallPort(int port) {
        String os = System.getProperty("os.name", "").toLowerCase();
        if (!os.contains("win")) {
            return;
        }
        String javaExe = resolveCurrentJavaExe();
        String jcefHelperExe = new java.io.File(
                System.getProperty("user.home"),
                ".scoutingpro27\\jcef-bundle\\jcef_helper.exe"
        ).getAbsolutePath();
        applyWindowsFirewallPort(
                port,
                NetworkUtil::isCurrentProcessAdmin,
                () -> isWindowsFirewallPortAllowed(port),
                NetworkUtil::isWindowsFirewallWebRtcUdpAllowed,
                NetworkUtil::hasWindowsFirewallAppBlockRule,
                () -> applyWindowsFirewallRulesDirectly(port, javaExe, jcefHelperExe)
        );
    }

    // Why: Startup firewall setup must never spawn PowerShell or unsolicited UAC prompts on Windows 11
    // (where Windows Terminal ignores -WindowStyle Hidden and flashes consoles on every launch).
    // Already-elevated processes apply rules directly via netsh; standard user launches stay silent
    // and rely on Windows Defender's prompt or explicit loopback POST /api/system/open-firewall-cmd.
    static boolean applyWindowsFirewallPort(
            int port,
            java.util.function.BooleanSupplier isAdmin,
            java.util.function.BooleanSupplier isTcpAllowed,
            java.util.function.BooleanSupplier isUdpAllowed,
            java.util.function.BooleanSupplier hasBlockRule,
            java.util.function.BooleanSupplier applyDirectlyAction) {
        boolean tcpAllowed = isTcpAllowed.getAsBoolean();
        boolean udpAllowed = isUdpAllowed.getAsBoolean();
        boolean hasAppBlock = hasBlockRule.getAsBoolean();

        if (tcpAllowed && udpAllowed && !hasAppBlock) {
            System.out.println("[Firewall] Windows 防火墙规则 (TCP " + port + " & WebRTC UDP 1024-65535 edge=yes) 已就绪");
            return true;
        }

        if (isAdmin.getAsBoolean()) {
            boolean applied = applyDirectlyAction.getAsBoolean();
            if (applied) {
                System.out.println("[Firewall] 已在管理员权限下通过 netsh 静默完成 Windows 防火墙放行配置");
            } else {
                System.err.println("[Firewall] 警告：管理员模式下 netsh 配置防火墙规则未完全生效");
            }
            return applied;
        }

        System.out.println("[Firewall] 当前非管理员权限，已跳过启动期自动 UAC/PowerShell 防火墙配置（避免弹窗打扰；可依赖 Windows 防火墙默认提示或通过本机 /api/system/open-firewall-cmd 按需放行）");
        return false;
    }

    private static boolean applyWindowsFirewallRulesDirectly(int port, String javaExe, String jcefHelperExe) {
        String cleanJavaExe = javaExe == null ? "" : javaExe.replace("\"", "").trim();
        String cleanJcefExe = jcefHelperExe == null ? "" : jcefHelperExe.replace("\"", "").trim();
        try {
            // 1. Delete only ScoutingPro27's own prior rules and any ScoutingPro27* inbound block rules
            runNetshSilently("advfirewall", "firewall", "delete", "rule", "name=ScoutingPro27 WebRTC UDP");
            runNetshSilently("advfirewall", "firewall", "delete", "rule", "name=ScoutingPro27 WebRTC UDP v2");
            runNetshSilently("advfirewall", "firewall", "delete", "rule", "name=ScoutingPro27 Inbound (" + port + ")");
            runNetshSilently("advfirewall", "firewall", "delete", "rule", "name=ScoutingPro27 App Java");
            runNetshSilently("advfirewall", "firewall", "delete", "rule", "name=ScoutingPro27 App JCEF");

            byte[] rulesRaw = runNetshCapture("advfirewall", "firewall", "show", "rule", "name=all", "dir=in");
            for (String blockName : findScoutingProInboundBlockRuleNamesFromBytes(rulesRaw)) {
                runNetshSilently("advfirewall", "firewall", "delete", "rule", "name=" + blockName, "dir=in");
            }

            // 2. Allow TCP service port (scoped to current Java executable when known)
            List<String> tcpCmd = new ArrayList<>(List.of(
                    "advfirewall", "firewall", "add", "rule",
                    "name=ScoutingPro27 Inbound (" + port + ")",
                    "dir=in", "action=allow", "protocol=TCP", "localport=" + port
            ));
            if (!cleanJavaExe.isEmpty()) {
                tcpCmd.add("program=" + cleanJavaExe);
            }
            tcpCmd.add("profile=any");
            runNetshSilently(tcpCmd.toArray(new String[0]));

            // 3. Scope WebRTC UDP & Java app rules strictly to the current Java executable
            if (!cleanJavaExe.isEmpty()) {
                runNetshSilently(
                        "advfirewall", "firewall", "add", "rule",
                        "name=ScoutingPro27 WebRTC UDP v2",
                        "dir=in", "action=allow", "protocol=UDP", "localport=1024-65535",
                        "program=" + cleanJavaExe, "profile=any", "edge=yes"
                );
                runNetshSilently(
                        "advfirewall", "firewall", "add", "rule",
                        "name=ScoutingPro27 App Java",
                        "dir=in", "action=allow",
                        "program=" + cleanJavaExe, "profile=any", "edge=yes"
                );
            }

            // 4. Allow jcef_helper.exe when present
            if (!cleanJcefExe.isEmpty() && new File(cleanJcefExe).exists()) {
                runNetshSilently(
                        "advfirewall", "firewall", "add", "rule",
                        "name=ScoutingPro27 App JCEF",
                        "dir=in", "action=allow",
                        "program=" + cleanJcefExe, "profile=any", "edge=yes"
                );
            }
            invalidateFirewallPortCache(port);
            return isWindowsFirewallPortAllowed(port) && isWindowsFirewallWebRtcUdpAllowed();
        } catch (Exception e) {
            System.err.println("[Firewall] 直接通过 netsh 配置 Windows 防火墙异常: " + e.getMessage());
            return false;
        }
    }

    private static int runNetshSilently(String... args) {
        List<String> cmd = new ArrayList<>(args.length + 1);
        cmd.add("netsh");
        Collections.addAll(cmd, args);
        CommandResult res = runCommandWithTimeout(NETSH_WRITE_TIMEOUT_MS, cmd.toArray(new String[0]));
        return res.timedOut ? -1 : res.exitCode;
    }

    private static byte[] runNetshCapture(String... args) {
        List<String> cmd = new ArrayList<>(args.length + 1);
        cmd.add("netsh");
        Collections.addAll(cmd, args);
        CommandResult res = runCommandWithTimeout(NETSH_WRITE_TIMEOUT_MS, cmd.toArray(new String[0]));
        return res.output;
    }

    static String escapePowerShellDoubleQuoted(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        // Why: Escape PowerShell backtick, double quote, and `$` so paths like `C:\$Data\app.exe`
        // are passed verbatim inside double-quoted script arguments instead of expanding variables.
        return value.replace("`", "``").replace("\"", "`\"").replace("$", "`$");
    }

    static String buildWindowsNetworkAndFirewallSetupScript(int port) {
        String javaExe = resolveCurrentJavaExe();
        String jcefHelperExe = new java.io.File(
                System.getProperty("user.home"),
                ".scoutingpro27\\jcef-bundle\\jcef_helper.exe"
        ).getAbsolutePath();
        return buildWindowsNetworkAndFirewallSetupScript(port, javaExe, jcefHelperExe);
    }

    static String buildWindowsNetworkAndFirewallSetupScript(int port, String javaExe, String jcefHelperExe) {
        String cleanJavaExe = javaExe == null ? "" : javaExe.replace("\"", "").trim();
        String cleanJcefExe = jcefHelperExe == null ? "" : jcefHelperExe.replace("\"", "").trim();
        String escapedJavaExe = escapePowerShellDoubleQuoted(cleanJavaExe);
        String escapedJcefExe = escapePowerShellDoubleQuoted(cleanJcefExe);

        StringBuilder sb = new StringBuilder();
        sb.append("$ErrorActionPreference = 'SilentlyContinue'; ");

        // 1. 幂等清理并重建仅属于 ScoutingPro27 的防火墙规则（严禁扫描或删除第三方 Java/CEF 规则）
        sb.append("netsh advfirewall firewall delete rule name=\"ScoutingPro27 WebRTC UDP\" | Out-Null; ");
        sb.append("netsh advfirewall firewall delete rule name=\"ScoutingPro27 WebRTC UDP v2\" | Out-Null; ");
        sb.append("netsh advfirewall firewall delete rule name=\"ScoutingPro27 Inbound (").append(port).append(")\" | Out-Null; ");
        sb.append("netsh advfirewall firewall delete rule name=\"ScoutingPro27 App Java\" | Out-Null; ");
        sb.append("netsh advfirewall firewall delete rule name=\"ScoutingPro27 App JCEF\" | Out-Null; ");
        sb.append("Get-NetFirewallRule -DisplayName 'ScoutingPro27*' -ErrorAction SilentlyContinue | ")
          .append("Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } | ")
          .append("Remove-NetFirewallRule -ErrorAction SilentlyContinue; ");

        // 2. 放行 TCP 服务端口（当 javaExe 可用时绑定到当前 Java 进程）
        sb.append("netsh advfirewall firewall add rule name=\"ScoutingPro27 Inbound (").append(port)
          .append(")\" dir=in action=allow protocol=TCP localport=").append(port);
        if (!cleanJavaExe.isEmpty()) {
            sb.append(" program=\"").append(escapedJavaExe).append("\"");
        }
        sb.append(" profile=any | Out-Null; ");

        // 3. 仅在已知当前 Java 进程路径时放行作用域限定的 WebRTC UDP 端口与 Java 应用规则，严禁为全系统进程全局开放 UDP 1024-65535
        if (!cleanJavaExe.isEmpty()) {
            sb.append("netsh advfirewall firewall add rule name=\"ScoutingPro27 WebRTC UDP v2\" dir=in action=allow protocol=UDP localport=1024-65535 program=\"")
              .append(escapedJavaExe).append("\" profile=any edge=yes | Out-Null; ");
            sb.append("netsh advfirewall firewall add rule name=\"ScoutingPro27 App Java\" dir=in action=allow program=\"")
              .append(escapedJavaExe).append("\" profile=any edge=yes | Out-Null; ");
        }

        // 4. 若存在内置 jcef_helper.exe，显式为其添加带 edge=yes 的应用程序级入站 Allow 规则
        if (!cleanJcefExe.isEmpty()) {
            sb.append("if (Test-Path '").append(cleanJcefExe.replace("'", "''")).append("') { ");
            sb.append("netsh advfirewall firewall add rule name=\"ScoutingPro27 App JCEF\" dir=in action=allow program=\"")
              .append(escapedJcefExe).append("\" profile=any edge=yes | Out-Null; ");
            sb.append("}; ");
        }

        // 注意：此脚本只允许修改 Windows 防火墙规则，严禁修改任何系统路由、接口跃点数 (InterfaceMetric)、
        // WeakHost 模型或 TUN/Loopback 上的路由与地址。历史版本曾对此进行“自愈”，会破坏 Clash/Mihomo 等
        // TUN 代理的自身路由与出站绑定，导致代理全部节点不可用。

        return sb.toString();
    }

    public static boolean openWindowsFirewallPrompt(int port) {
        if (shouldSkipFirewallCheck()) {
            System.out.println("[Firewall] Skip guard active (ENABLE_TEST_CLEANUP / SKIP_FIREWALL_CHECK); skipping Windows firewall UAC prompt for port " + port);
            return false;
        }
        String javaExe = resolveCurrentJavaExe();
        String jcefHelperExe = new java.io.File(
                System.getProperty("user.home"),
                ".scoutingpro27\\jcef-bundle\\jcef_helper.exe"
        ).getAbsolutePath();
        return openWindowsFirewallPrompt(
                port,
                NetworkUtil::isCurrentProcessAdmin,
                () -> applyWindowsFirewallRulesDirectly(port, javaExe, jcefHelperExe),
                () -> {
                    String psScript = buildWindowsNetworkAndFirewallSetupScript(port, javaExe, jcefHelperExe);
                    String encodedCommand = java.util.Base64.getEncoder().encodeToString(
                            psScript.getBytes(java.nio.charset.StandardCharsets.UTF_16LE)
                    );
                    return openWindowsFirewallPrompt(port, encodedCommand);
                }
        );
    }

    static boolean openWindowsFirewallPrompt(
            int port,
            BooleanSupplier isAdmin,
            BooleanSupplier applyDirectlyAction,
            BooleanSupplier launchElevatedAction
    ) {
        invalidateFirewallPortCache(port);
        if (isAdmin.getAsBoolean()) {
            boolean applied = applyDirectlyAction.getAsBoolean();
            invalidateFirewallPortCache(port);
            if (applied) {
                System.out.println("[Firewall] 当前已是管理员权限，已通过 netsh 直接完成 Windows 防火墙放行配置");
            }
            return applied;
        }
        boolean elevated = launchElevatedAction.getAsBoolean();
        invalidateFirewallPortCache(port);
        return elevated;
    }

    private static boolean openWindowsFirewallPrompt(int port, String encodedCommand) {
        try {
            CommandResult res = runCommandWithTimeout(
                    60_000L,
                    "powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command",
                    "Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-WindowStyle','Hidden','-EncodedCommand','" +
                    encodedCommand + "' -Verb RunAs -Wait -WindowStyle Hidden"
            );
            int exitCode = res.timedOut ? -1 : res.exitCode;
            invalidateFirewallPortCache(port);
            boolean bothAllowed = isWindowsFirewallPortAllowed(port) && isWindowsFirewallWebRtcUdpAllowed();
            if (exitCode == 0 && bothAllowed) {
                System.out.println("[Firewall] Windows 防火墙 (TCP " + port + " & UDP 1024-65535 edge=yes) 已通过管理员提权配置成功");
                return true;
            }
            System.err.println("[Firewall] UAC 提权执行结束，exitCode=" + exitCode + ", bothAllowed=" + bothAllowed);
            return bothAllowed;
        } catch (Exception e) {
            System.err.println("[Firewall] 唤起 Windows 防火墙提权执行异常: " + e.getMessage());
            return false;
        }
    }

    static List<Charset> resolveWindowsConsoleCharsets() {
        Set<Charset> charsets = new LinkedHashSet<>();
        for (String prop : new String[]{"sun.stdout.encoding", "native.encoding", "sun.jnu.encoding"}) {
            String name = System.getProperty(prop);
            if (name != null && !name.isBlank()) {
                try {
                    charsets.add(Charset.forName(name.trim()));
                } catch (Exception ignored) {}
            }
        }
        charsets.add(Charset.defaultCharset());
        charsets.add(StandardCharsets.UTF_8);
        return new ArrayList<>(charsets);
    }

    private static final java.util.regex.Pattern NETSH_HEADER_LINE =
            java.util.regex.Pattern.compile("^[A-Za-z\\u4e00-\\u9fa5][A-Za-z0-9\\u4e00-\\u9fa5 _-]{1,28}:(?:\\s+|$)");

    static String unwrapNetshLines(String netshOutput) {
        if (netshOutput == null || netshOutput.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder(netshOutput.length());
        String[] lines = netshOutput.split("\\r?\\n");
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("---")) {
                if (sb.length() > 0) sb.append('\n');
                sb.append(line);
            } else if (sb.length() == 0 || NETSH_HEADER_LINE.matcher(line).find()) {
                if (sb.length() > 0) sb.append('\n');
                sb.append(line);
            } else {
                // Why: netsh wraps long Program: paths across lines without spaces (e.g. "...scoutingpro27\r\n.exe").
                sb.append(line);
            }
        }
        return sb.toString();
    }

    static boolean matchesJavaExeInNetshOutput(byte[] rawOutput, String javaExe) {
        if (rawOutput == null || rawOutput.length == 0 || javaExe == null || javaExe.isBlank()) {
            return false;
        }
        String needle = javaExe.toLowerCase(Locale.ROOT);
        for (Charset cs : resolveWindowsConsoleCharsets()) {
            String decoded = new String(rawOutput, cs);
            if (decoded.toLowerCase(Locale.ROOT).contains(needle)) {
                return true;
            }
            if (unwrapNetshLines(decoded).toLowerCase(Locale.ROOT).contains(needle)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isWindowsFirewallWebRtcUdpAllowed() {
        String os = System.getProperty("os.name", "").toLowerCase();
        if (!os.contains("win")) {
            return true;
        }
        String javaExe = resolveCurrentJavaExe();
        if (javaExe.isEmpty()) {
            return true;
        }
        CommandResult res = runCommandWithTimeout(
                NETSH_QUERY_TIMEOUT_MS,
                "netsh", "advfirewall", "firewall", "show", "rule",
                "name=ScoutingPro27 WebRTC UDP v2", "verbose"
        );
        return !res.timedOut && res.exitCode == 0 && matchesJavaExeInNetshOutput(res.output, javaExe);
    }

    static List<String> findScoutingProInboundBlockRuleNames(String netshOutput) {
        if (netshOutput == null || netshOutput.isBlank()) {
            return Collections.emptyList();
        }
        Set<String> blockedNames = new LinkedHashSet<>();
        String unwrapped = unwrapNetshLines(netshOutput);
        String currentName = null;
        boolean currentEnabled = false;
        boolean currentInbound = true;
        boolean currentBlock = false;

        String[] lines = unwrapped.split("\\r?\\n");
        for (int i = 0; i <= lines.length; i++) {
            String line = i < lines.length ? lines[i].trim() : "";
            boolean isNewRuleHeader = line.startsWith("Rule Name:") || line.startsWith("规则名称:");
            if (line.isEmpty() || isNewRuleHeader) {
                if (currentName != null
                        && currentName.toLowerCase(Locale.ROOT).startsWith("scoutingpro27")
                        && currentEnabled
                        && currentInbound
                        && currentBlock) {
                    blockedNames.add(currentName);
                }
                if (isNewRuleHeader) {
                    int colonIdx = line.indexOf(':');
                    currentName = line.substring(colonIdx + 1).trim();
                    currentEnabled = false;
                    currentInbound = true;
                    currentBlock = false;
                } else {
                    currentName = null;
                    currentEnabled = false;
                    currentInbound = true;
                    currentBlock = false;
                }
                continue;
            }
            int colonIdx = line.indexOf(':');
            if (colonIdx <= 0) {
                continue;
            }
            String key = line.substring(0, colonIdx).trim().toLowerCase(Locale.ROOT);
            String val = line.substring(colonIdx + 1).trim().toLowerCase(Locale.ROOT);
            if ("enabled".equals(key) || "已启用".equals(key)) {
                currentEnabled = "yes".equals(val) || "是".equals(val) || "true".equals(val);
            } else if ("direction".equals(key) || "方向".equals(key)) {
                currentInbound = "in".equals(val) || "入".equals(val) || "inbound".equals(val);
            } else if ("action".equals(key) || "操作".equals(key)) {
                currentBlock = "block".equals(val) || "阻止".equals(val);
            }
        }
        return new ArrayList<>(blockedNames);
    }

    static boolean hasScoutingProInboundBlockRule(String netshOutput) {
        return !findScoutingProInboundBlockRuleNames(netshOutput).isEmpty();
    }

    private static List<String> findScoutingProInboundBlockRuleNamesFromBytes(byte[] rawOut) {
        if (rawOut == null || rawOut.length == 0) {
            return Collections.emptyList();
        }
        Set<String> names = new LinkedHashSet<>();
        for (Charset cs : resolveWindowsConsoleCharsets()) {
            names.addAll(findScoutingProInboundBlockRuleNames(new String(rawOut, cs)));
        }
        return new ArrayList<>(names);
    }

    public static boolean hasWindowsFirewallAppBlockRule() {
        String os = System.getProperty("os.name", "").toLowerCase();
        if (!os.contains("win")) {
            return false;
        }
        try {
            byte[] rawOut = runNetshCapture("advfirewall", "firewall", "show", "rule", "name=all", "dir=in");
            return !findScoutingProInboundBlockRuleNamesFromBytes(rawOut).isEmpty();
        } catch (Exception e) {
            return false;
        }
    }
}
