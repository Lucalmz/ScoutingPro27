package com.bear27570.app.ui;

import com.bear27570.app.Main;

import javax.imageio.ImageIO;
import javax.swing.*;
import javax.swing.border.EmptyBorder;
import java.awt.*;
import java.awt.event.*;
import java.awt.geom.*;
import java.awt.image.BufferedImage;
import java.io.InputStream;

/**
 * Custom Pit Wall window title bar for ScoutingPro27 (Scheme A: recessed shell).
 * 28px tall #07090A header with no bottom border, 14px logo + muted title,
 * and Win11-inspired Fluent window controls with 200ms ease-out micro-animations.
 */
public class CustomTitleBar extends JPanel {
    private static final int TITLE_BAR_HEIGHT = 28;
    private static final int BUTTON_WIDTH = 44;
    private static final long ANIM_DURATION_NANOS = 200_000_000L; // 200ms

    private static final Color BG_COLOR = new Color(0x07, 0x09, 0x0A);          // Pit Wall --g-950 #07090A
    private static final Color TEXT_COLOR = new Color(0xE6, 0xEB, 0xEE);        // Pit Wall --g-100 #E6EBEE
    private static final Color MUTED_COLOR = new Color(0x8A, 0x95, 0x9D);       // Muted title #8A959D
    private static final Color DIM_COLOR = new Color(0x5C, 0x66, 0x6D);         // Inactive dimmed text #5C666D
    private static final Color ICON_IDLE_COLOR = new Color(0xC3, 0xCB, 0xD1);   // Pit Wall --g-200 #C3CBD1
    private static final Color ICON_INACTIVE_COLOR = new Color(0x6B, 0x75, 0x7C); // Inactive control icon #6B757C
    private static final Color ICON_HOVER_COLOR = new Color(0xF6, 0xF8, 0xF9);  // Pit Wall --g-50 #F6F8F9
    private static final Color CLOSE_HOVER_COLOR = new Color(0xFF, 0x55, 0x77); // Pit Wall error #FF5577
    private static final Color CLOSE_PRESS_COLOR = new Color(0xE0, 0x40, 0x5F); // Pressed close #E0405F

    private final JFrame frame;
    private Point mouseClickScreen;
    private Point frameStartLocation;
    private final JLabel titleLabel;
    private final AnimatedControlButton minimizeButton;
    private final AnimatedControlButton maximizeButton;
    private final AnimatedControlButton closeButton;

    private float activeProgress = 1.0f;
    private float activeFrom = 1.0f;
    private float activeTarget = 1.0f;
    private long activeStartNanos = 0L;
    private final Timer focusTimer;

    public CustomTitleBar(JFrame frame) {
        this.frame = frame;
        setPreferredSize(new Dimension(0, TITLE_BAR_HEIGHT));
        setBackground(BG_COLOR);
        setLayout(new BorderLayout());

        // 1. Left side: 14px Logo + "ScoutingPro 27" vertically centered via GridBagLayout
        JPanel leftPanel = new JPanel(new GridBagLayout());
        leftPanel.setOpaque(false);
        leftPanel.setBorder(new EmptyBorder(0, 10, 0, 0));

        GridBagConstraints gbc = new GridBagConstraints();
        gbc.gridy = 0;
        gbc.anchor = GridBagConstraints.CENTER;

        BufferedImage logoImg = loadLogoImage();
        if (logoImg != null) {
            HighResLogoComponent logoComponent = new HighResLogoComponent(logoImg, 14);
            setupDragListeners(logoComponent);
            gbc.gridx = 0;
            gbc.insets = new Insets(0, 0, 0, 7);
            leftPanel.add(logoComponent, gbc);
        }

        titleLabel = new AntialiasedLabel("ScoutingPro 27");
        titleLabel.setFont(resolveTitleFont());
        titleLabel.setForeground(MUTED_COLOR);
        // Reserve breathing width so the final glyph isn't clipped under fractional metrics
        titleLabel.setBorder(new EmptyBorder(0, 0, 0, 4));
        gbc.gridx = 1;
        gbc.insets = new Insets(0, 0, 0, 0);
        leftPanel.add(titleLabel, gbc);

        add(leftPanel, BorderLayout.WEST);

        // 2. Center: Draggable Spacer
        JPanel centerPanel = new JPanel();
        centerPanel.setOpaque(false);
        add(centerPanel, BorderLayout.CENTER);

        // 3. Right: Window Control Buttons (Minimize, Maximize/Restore, Close)
        JPanel controlsPanel = new JPanel(new GridLayout(1, 3, 0, 0));
        controlsPanel.setOpaque(false);

        minimizeButton = (AnimatedControlButton) createControlButton("min");
        maximizeButton = (AnimatedControlButton) createControlButton("max");
        closeButton = (AnimatedControlButton) createControlButton("close");

        controlsPanel.add(minimizeButton);
        controlsPanel.add(maximizeButton);
        controlsPanel.add(closeButton);

        add(controlsPanel, BorderLayout.EAST);

        // Setup drag listeners on all non-button title bar areas (first listener on leftPanel & centerPanel)
        setupDragListeners(this);
        setupDragListeners(leftPanel);
        setupDragListeners(titleLabel);
        setupDragListeners(centerPanel);

        // Smooth 200ms ease-out fade on window activate / deactivate
        focusTimer = new Timer(16, e -> {
            long elapsed = System.nanoTime() - activeStartNanos;
            float t = clamp01((float) elapsed / (float) ANIM_DURATION_NANOS);
            activeProgress = activeFrom + (activeTarget - activeFrom) * easeOutCubic(t);
            if (t >= 1.0f) {
                activeProgress = activeTarget;
                ((Timer) e.getSource()).stop();
            }
            titleLabel.setForeground(lerpColor(DIM_COLOR, MUTED_COLOR, activeProgress));
            minimizeButton.setActiveProgress(activeProgress);
            maximizeButton.setActiveProgress(activeProgress);
            closeButton.setActiveProgress(activeProgress);
            repaint();
        });

        frame.addWindowListener(new WindowAdapter() {
            @Override
            public void windowActivated(WindowEvent e) {
                startFocusTween(1.0f);
            }

            @Override
            public void windowDeactivated(WindowEvent e) {
                startFocusTween(0.0f);
            }
        });

        // Crossfade maximize/restore glyph on window state changes
        frame.addWindowStateListener(e -> {
            if (maximizeButton != null) {
                boolean isMax = (e.getNewState() & JFrame.MAXIMIZED_BOTH) != 0;
                maximizeButton.animateMaximizedState(isMax);
            }
        });
    }

    private void startFocusTween(float target) {
        if (Math.abs(activeTarget - target) < 0.001f && !focusTimer.isRunning()) {
            return;
        }
        activeFrom = activeProgress;
        activeTarget = target;
        activeStartNanos = System.nanoTime();
        if (!focusTimer.isRunning()) {
            focusTimer.start();
        }
    }

    private static Font resolveTitleFont() {
        Font semi = new Font("Segoe UI Semibold", Font.PLAIN, 12).deriveFont(11.5f);
        if (semi.getFamily().toLowerCase().contains("segoe")) {
            return semi;
        }
        return new Font("Segoe UI", Font.BOLD, 12).deriveFont(11.5f);
    }

    private static float clamp01(float v) {
        return Math.max(0.0f, Math.min(1.0f, v));
    }

    private static int clamp255(int v) {
        return Math.max(0, Math.min(255, v));
    }

    private static float easeOutCubic(float t) {
        float inv = 1.0f - clamp01(t);
        return 1.0f - inv * inv * inv;
    }

    private static Color lerpColor(Color from, Color to, float t) {
        float k = clamp01(t);
        int r = clamp255(Math.round(from.getRed() + (to.getRed() - from.getRed()) * k));
        int g = clamp255(Math.round(from.getGreen() + (to.getGreen() - from.getGreen()) * k));
        int b = clamp255(Math.round(from.getBlue() + (to.getBlue() - from.getBlue()) * k));
        return new Color(r, g, b);
    }

    private static class AntialiasedLabel extends JLabel {
        AntialiasedLabel(String text) {
            super(text);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = (Graphics2D) g.create();
            g2.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HRGB);
            g2.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
            super.paintComponent(g2);
            g2.dispose();
        }
    }

    private BufferedImage loadLogoImage() {
        String[] possiblePaths = {
            "/logo_transparent.png",
            "/logo.png",
            "/public/logo_transparent.png",
            "/public/logo.png",
            "/icon.png",
            "/app_icon.png",
            "/assets/logo-bear.png"
        };
        for (String path : possiblePaths) {
            try (InputStream in = getClass().getResourceAsStream(path)) {
                if (in != null) {
                    BufferedImage img = ImageIO.read(in);
                    if (img != null) {
                        return trimTransparentPadding(img);
                    }
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    private static BufferedImage trimTransparentPadding(BufferedImage src) {
        if (src == null) return null;
        int width = src.getWidth();
        int height = src.getHeight();
        int minX = width, minY = height, maxX = 0, maxY = 0;
        boolean hasContent = false;

        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                int alpha = (src.getRGB(x, y) >>> 24);
                if (alpha > 15) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                    hasContent = true;
                }
            }
        }

        if (!hasContent) return src;

        // Add small proportional breathing padding (~4%) so edge anti-aliasing isn't clipped
        int cropW = maxX - minX + 1;
        int cropH = maxY - minY + 1;
        int pad = Math.max(2, Math.max(cropW, cropH) / 25);
        int paddedX = Math.max(0, minX - pad);
        int paddedY = Math.max(0, minY - pad);
        int paddedW = Math.min(width - paddedX, cropW + (minX - paddedX) + pad);
        int paddedH = Math.min(height - paddedY, cropH + (minY - paddedY) + pad);

        return src.getSubimage(paddedX, paddedY, paddedW, paddedH);
    }

    /**
     * High-DPI aware logo component that preserves original master resolution
     * and performs smooth progressive multi-step downsampling directly to physical screen pixels,
     * prioritizing pixel-perfect pre-rendered Lanczos assets when available.
     */
    static class HighResLogoComponent extends JComponent {
        private final BufferedImage masterImage;
        private int cachedDevW = -1;
        private int cachedDevH = -1;
        private BufferedImage cachedScaledImage = null;

        public HighResLogoComponent(BufferedImage image, int targetSize) {
            this.masterImage = image;
            setPreferredSize(new Dimension(targetSize, targetSize));
            setMinimumSize(new Dimension(targetSize, targetSize));
            setMaximumSize(new Dimension(targetSize, targetSize));
            setOpaque(false);
        }

        @Override
        protected void paintComponent(Graphics g) {
            super.paintComponent(g);
            if (masterImage == null) return;

            Graphics2D g2 = (Graphics2D) g.create();
            g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g2.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g2.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g2.setRenderingHint(RenderingHints.KEY_ALPHA_INTERPOLATION, RenderingHints.VALUE_ALPHA_INTERPOLATION_QUALITY);
            g2.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);

            int compW = getWidth();
            int compH = getHeight();

            // Detect device DPI scaling factor (e.g. 1.0x, 1.25x, 1.5x, 2.0x on Windows)
            AffineTransform tx = g2.getTransform();
            double scaleX = (tx != null) ? tx.getScaleX() : 1.0;
            double scaleY = (tx != null) ? tx.getScaleY() : 1.0;

            int targetDevW = Math.max(1, (int) Math.round(compW * scaleX));
            int targetDevH = Math.max(1, (int) Math.round(compH * scaleY));

            // Load matching pre-rendered Lanczos asset or scale progressively with premultiplied alpha
            BufferedImage scaled = getCachedScaledLogo(targetDevW, targetDevH);

            int drawW = Math.max(1, (int) Math.round(scaled.getWidth() / scaleX));
            int drawH = Math.max(1, (int) Math.round(scaled.getHeight() / scaleY));
            int x = (compW - drawW) / 2;
            int y = (compH - drawH) / 2;

            g2.drawImage(scaled, x, y, drawW, drawH, null);
            g2.dispose();
        }

        BufferedImage getCachedScaledLogo(int targetDevW, int targetDevH) {
            if (cachedScaledImage != null && cachedDevW == targetDevW && cachedDevH == targetDevH) {
                return cachedScaledImage;
            }
            cachedScaledImage = getBestScaledLogo(masterImage, targetDevW, targetDevH);
            cachedDevW = targetDevW;
            cachedDevH = targetDevH;
            return cachedScaledImage;
        }

        private static BufferedImage getBestScaledLogo(BufferedImage master, int targetW, int targetH) {
            // First check if a pre-rendered pixel-perfect Lanczos asset is available in classpath
            int[] sizes = { 24, 28, 30, 36, 42, 48, 60, 64, 128 };
            int matched = -1;
            for (int s : sizes) {
                if (s >= Math.max(targetW, targetH)) {
                    matched = s;
                    break;
                }
            }
            if (matched > 0) {
                String resPath = "/logo_" + matched + ".png";
                try (InputStream in = HighResLogoComponent.class.getResourceAsStream(resPath)) {
                    if (in != null) {
                        BufferedImage img = ImageIO.read(in);
                        if (img != null) {
                            if (img.getWidth() == targetW && img.getHeight() == targetH) {
                                return img;
                            }
                            return getProgressiveScaledInstance(img, targetW, targetH);
                        }
                    }
                } catch (Exception ignored) {}
            }

            return getProgressiveScaledInstance(master, targetW, targetH);
        }

        private static BufferedImage getProgressiveScaledInstance(BufferedImage img, int targetW, int targetH) {
            int w = img.getWidth();
            int h = img.getHeight();

            if (w <= targetW && h <= targetH) {
                return img;
            }

            BufferedImage current = img;
            do {
                if (w > targetW) {
                    w = Math.max(targetW, w / 2);
                }
                if (h > targetH) {
                    h = Math.max(targetH, h / 2);
                }

                BufferedImage step = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB_PRE);
                Graphics2D gStep = step.createGraphics();
                gStep.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                gStep.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
                gStep.setRenderingHint(RenderingHints.KEY_ALPHA_INTERPOLATION, RenderingHints.VALUE_ALPHA_INTERPOLATION_QUALITY);
                gStep.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
                gStep.drawImage(current, 0, 0, w, h, null);
                gStep.dispose();

                current = step;
            } while (w > targetW || h > targetH);

            return current;
        }
    }

    private void setupDragListeners(Component comp) {
        comp.addMouseListener(new MouseAdapter() {
            @Override
            public void mousePressed(MouseEvent e) {
                if (SwingUtilities.isLeftMouseButton(e)) {
                    mouseClickScreen = e.getLocationOnScreen();
                    frameStartLocation = frame.getLocation();
                }
            }

            @Override
            public void mouseClicked(MouseEvent e) {
                if (e.getClickCount() == 2 && SwingUtilities.isLeftMouseButton(e)) {
                    toggleMaximize();
                }
            }
        });

        comp.addMouseMotionListener(new MouseMotionAdapter() {
            @Override
            public void mouseDragged(MouseEvent e) {
                if (mouseClickScreen == null || frameStartLocation == null) return;
                Point current = e.getLocationOnScreen();

                if ((frame.getExtendedState() & JFrame.MAXIMIZED_BOTH) != 0) {
                    // Restore smoothly around cursor when dragging a maximized window across single or multi-monitor setups
                    double percentX = Math.max(0.0, Math.min(1.0, (double) (mouseClickScreen.x - frame.getX()) / Math.max(1, frame.getWidth())));
                    toggleMaximize();
                    int newWidth = frame.getWidth();
                    int newX = (int) (current.x - percentX * newWidth);
                    int newY = Math.max(0, current.y - TITLE_BAR_HEIGHT / 2);
                    frame.setLocation(newX, newY);
                    frameStartLocation = new Point(newX, newY);
                    mouseClickScreen = current;
                    return;
                }

                int dx = current.x - mouseClickScreen.x;
                int dy = current.y - mouseClickScreen.y;
                frame.setLocation(frameStartLocation.x + dx, frameStartLocation.y + dy);
            }
        });
    }

    private void toggleMaximize() {
        if ((frame.getExtendedState() & JFrame.MAXIMIZED_BOTH) != 0) {
            frame.setExtendedState(JFrame.NORMAL);
        } else {
            GraphicsConfiguration gc = frame.getGraphicsConfiguration();
            Rectangle bounds = gc.getBounds();
            Insets insets = Toolkit.getDefaultToolkit().getScreenInsets(gc);
            Rectangle maxBounds = new Rectangle(
                bounds.x + insets.left,
                bounds.y + insets.top,
                bounds.width - insets.left - insets.right,
                bounds.height - insets.top - insets.bottom
            );
            frame.setMaximizedBounds(maxBounds);
            frame.setExtendedState(JFrame.MAXIMIZED_BOTH);
        }
        Main.updateWindowShape(frame);
        if (maximizeButton != null) {
            boolean isMax = (frame.getExtendedState() & JFrame.MAXIMIZED_BOTH) != 0;
            maximizeButton.animateMaximizedState(isMax);
        }
    }

    private JButton createControlButton(String type) {
        Runnable action = null;
        if ("min".equals(type)) {
            action = () -> frame.setExtendedState(frame.getExtendedState() | JFrame.ICONIFIED);
        } else if ("max".equals(type)) {
            action = this::toggleMaximize;
        } else if ("close".equals(type)) {
            action = () -> frame.dispatchEvent(new WindowEvent(frame, WindowEvent.WINDOW_CLOSING));
        }
        return new AnimatedControlButton(type, frame, action);
    }

    /**
     * Win11-inspired Fluent window control button with time-based 200ms ease-out hover fade,
     * 200ms maximize/restore glyph crossfade, smooth inactive glyph dimming,
     * instant discrete press state, and crisp 1px vector glyphs.
     */
    private static class AnimatedControlButton extends JButton {
        private final String type;
        private float hoverProgress = 0.0f;
        private float hoverFrom = 0.0f;
        private float hoverTarget = 0.0f;
        private long hoverStartNanos = 0L;
        private boolean hoverAnimating = false;

        private float maxMorph;
        private float maxFrom;
        private float maxTarget;
        private long maxStartNanos = 0L;
        private boolean maxAnimating = false;

        private float activeProgress = 1.0f;
        private boolean pressed = false;
        private final Timer animTimer;

        public AnimatedControlButton(String type, JFrame frame, Runnable action) {
            this.type = type;
            boolean initiallyMax = (frame.getExtendedState() & JFrame.MAXIMIZED_BOTH) != 0;
            this.maxMorph = initiallyMax ? 1.0f : 0.0f;
            this.maxFrom = this.maxMorph;
            this.maxTarget = this.maxMorph;

            setPreferredSize(new Dimension(BUTTON_WIDTH, TITLE_BAR_HEIGHT));
            setFocusable(false);
            setBorderPainted(false);
            setContentAreaFilled(false);
            setOpaque(false);
            setBorder(null);
            setCursor(Cursor.getPredefinedCursor(Cursor.DEFAULT_CURSOR));

            animTimer = new Timer(16, e -> {
                long now = System.nanoTime();
                if (hoverAnimating) {
                    float t = clamp01((float) (now - hoverStartNanos) / (float) ANIM_DURATION_NANOS);
                    hoverProgress = hoverFrom + (hoverTarget - hoverFrom) * easeOutCubic(t);
                    if (t >= 1.0f) {
                        hoverProgress = hoverTarget;
                        hoverAnimating = false;
                    }
                }
                if (maxAnimating) {
                    float t = clamp01((float) (now - maxStartNanos) / (float) ANIM_DURATION_NANOS);
                    maxMorph = maxFrom + (maxTarget - maxFrom) * easeOutCubic(t);
                    if (t >= 1.0f) {
                        maxMorph = maxTarget;
                        maxAnimating = false;
                    }
                }
                repaint();
                if (!hoverAnimating && !maxAnimating) {
                    ((Timer) e.getSource()).stop();
                }
            });

            addMouseListener(new MouseAdapter() {
                @Override
                public void mouseEntered(MouseEvent e) {
                    startHoverTween(1.0f);
                }

                @Override
                public void mouseExited(MouseEvent e) {
                    pressed = false; // motion-exempt: 0ms 离散按下态切换，无可见插值
                    startHoverTween(0.0f);
                }

                @Override
                public void mousePressed(MouseEvent e) {
                    if (SwingUtilities.isLeftMouseButton(e)) {
                        pressed = true; // motion-exempt: 0ms 离散按下态切换，无可见插值
                        repaint();
                    }
                }

                @Override
                public void mouseReleased(MouseEvent e) {
                    if (SwingUtilities.isLeftMouseButton(e)) {
                        pressed = false; // motion-exempt: 0ms 离散按下态切换，无可见插值
                        repaint();
                    }
                }
            });

            if (action != null) {
                addActionListener(e -> action.run());
            }
        }

        private void startHoverTween(float target) {
            hoverFrom = hoverProgress;
            hoverTarget = target;
            hoverStartNanos = System.nanoTime();
            hoverAnimating = true;
            if (!animTimer.isRunning()) {
                animTimer.start();
            }
        }

        void animateMaximizedState(boolean maximized) {
            if (!"max".equals(type)) {
                return;
            }
            float target = maximized ? 1.0f : 0.0f;
            if (Math.abs(maxTarget - target) < 0.001f && !maxAnimating) {
                return;
            }
            if (Math.abs(maxTarget - target) < 0.001f && maxAnimating) {
                return;
            }
            maxFrom = maxMorph;
            maxTarget = target;
            maxStartNanos = System.nanoTime();
            maxAnimating = true;
            if (!animTimer.isRunning()) {
                animTimer.start();
            }
        }

        void setActiveProgress(float progress) {
            this.activeProgress = clamp01(progress);
            repaint();
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = (Graphics2D) g.create();
            g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g2.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
            g2.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);

            int w = getWidth();
            int h = getHeight();
            boolean isClose = "close".equals(type);

            // 1. Background highlight (no bottom divider line to preserve in Scheme A)
            if (isClose) {
                if (pressed) {
                    // motion-exempt: 0ms 离散按下态切换，无可见插值
                    g2.setColor(CLOSE_PRESS_COLOR);
                    g2.fillRect(0, 0, w, h);
                } else if (hoverProgress > 0.001f) {
                    int a = clamp255(Math.round(255.0f * hoverProgress));
                    g2.setColor(new Color(CLOSE_HOVER_COLOR.getRed(), CLOSE_HOVER_COLOR.getGreen(), CLOSE_HOVER_COLOR.getBlue(), a));
                    g2.fillRect(0, 0, w, h);
                }
            } else {
                if (pressed) {
                    // motion-exempt: 0ms 离散按下态切换，无可见插值
                    g2.setColor(new Color(TEXT_COLOR.getRed(), TEXT_COLOR.getGreen(), TEXT_COLOR.getBlue(), 18));
                    g2.fillRect(0, 0, w, h);
                } else if (hoverProgress > 0.001f) {
                    int a = clamp255(Math.round(26.0f * hoverProgress));
                    g2.setColor(new Color(TEXT_COLOR.getRed(), TEXT_COLOR.getGreen(), TEXT_COLOR.getBlue(), a));
                    g2.fillRect(0, 0, w, h);
                }
            }

            // 2. Icon color (Idle interpolated by activeProgress -> Hover: #F6F8F9 / #FFFFFF on close)
            Color baseColor = lerpColor(ICON_INACTIVE_COLOR, ICON_IDLE_COLOR, activeProgress);
            Color targetColor = isClose ? Color.WHITE : ICON_HOVER_COLOR;
            g2.setColor(lerpColor(baseColor, targetColor, pressed ? 1.0f : hoverProgress));

            // 3. Crisp 1px Fluent 10px glyphs aligned on half-pixels (no scale/rotation)
            int cx = w / 2;
            int cy = h / 2;
            g2.translate(cx, cy);
            g2.setStroke(new BasicStroke(1.0f, BasicStroke.CAP_SQUARE, BasicStroke.JOIN_MITER));

            if ("min".equals(type)) {
                g2.draw(new Line2D.Double(-5.0, 0.5, 5.0, 0.5));
            } else if ("max".equals(type)) {
                Composite original = g2.getComposite();
                float maxAlpha = 1.0f - maxMorph;
                if (maxAlpha >= 0.01f) {
                    g2.setComposite(AlphaComposite.getInstance(AlphaComposite.SRC_OVER, clamp01(maxAlpha)));
                    g2.draw(new RoundRectangle2D.Double(-4.5, -4.5, 9.0, 9.0, 1.2, 1.2));
                }
                if (maxMorph >= 0.01f) {
                    g2.setComposite(AlphaComposite.getInstance(AlphaComposite.SRC_OVER, clamp01(maxMorph)));
                    g2.draw(new RoundRectangle2D.Double(-4.5, -2.5, 7.0, 7.0, 1.0, 1.0));
                    Path2D.Double back = new Path2D.Double();
                    back.moveTo(-2.5, -2.5);
                    back.lineTo(-2.5, -4.5);
                    back.lineTo(4.5, -4.5);
                    back.lineTo(4.5, 2.5);
                    back.lineTo(2.5, 2.5);
                    g2.draw(back);
                }
                g2.setComposite(original);
            } else if ("close".equals(type)) {
                g2.draw(new Line2D.Double(-4.5, -4.5, 4.5, 4.5));
                g2.draw(new Line2D.Double(4.5, -4.5, -4.5, 4.5));
            }

            g2.dispose();
        }
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = (Graphics2D) g.create();
        // Recessed shell background (--g-950 #07090A), layered by tone with no bottom border
        g2.setColor(BG_COLOR);
        g2.fillRect(0, 0, getWidth(), getHeight());
        g2.dispose();
    }
}
