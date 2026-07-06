# 音乐可视化小程序技术实现文档

关联文档：`docs/music-visualizer-miniprogram-prd-design.md`

## 1. 技术目标

本项目要实现一款音乐可视化小程序，核心体验是将音频转成“乐谱星轨”风格的竖屏动态画面，并支持预览、编辑、导出和分享。

渲染技术优先级：

1. WebGPU：作为高性能主渲染后端，负责粒子、谱面、后处理和可选 GPU 计算。
2. WebGL2：作为主要兼容后端，覆盖小程序/小游戏和不支持 WebGPU 的移动端。
3. WebGL1/Canvas2D：作为低端兜底，仅保证基础预览，不承诺完整视觉效果。

关键原则：

- 渲染引擎做跨后端抽象，业务层不直接调用 WebGPU/WebGL API。
- 音频分析结果与渲染参数必须后端无关，保证 WebGPU 和 WebGL2 输出一致。
- 小程序端优先做实时预览，最终视频导出交给云端渲染服务。
- 所有视觉效果都可降级，保证低端设备可播放、可编辑、可导出。

## 2. 外部能力判断

### 2.1 WebGPU 能力边界

WebGPU 是现代 Web GPU API，提供图形渲染和通用 GPU 计算能力。它相比 WebGL 更接近现代图形 API，可以更低 JS 开销地管理缓冲区、纹理、管线和计算任务。

运行时能力探测：

```ts
async function detectGpuBackend(canvas: HTMLCanvasElement): Promise<RenderBackendType> {
  if ("gpu" in navigator) {
    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: "high-performance"
    });
    if (adapter) {
      const device = await adapter.requestDevice();
      if (device) return "webgpu";
    }
  }

  if (canvas.getContext("webgl2")) return "webgl2";
  if (canvas.getContext("webgl")) return "webgl1";
  return "canvas2d";
}
```

注意：

- 小程序环境不应假设存在标准浏览器的 `navigator.gpu`。
- 微信小程序/小游戏 Canvas 和 WebGL 能力需要以实际基础库、设备和运行容器为准。
- 因此 WebGPU 是目标架构的一等后端，但 MVP 必须同时实现 WebGL2 后端。

### 2.2 小程序环境策略

建议产品形态分两层：

- 微信小程序主包：账号、作品、上传、预览入口、导出任务管理。
- 可视化渲染页面：优先使用小游戏或同层 Canvas 能力，启用 WebGL2/WebGL。

推荐兼容策略：

| 环境 | 预览后端 | 导出策略 | 说明 |
| --- | --- | --- | --- |
| H5 / 桌面浏览器 | WebGPU 优先 | 本地预览 + 云端导出 | 研发和高级预览体验最好 |
| 微信小游戏 | WebGL2/WebGL 优先 | 云端导出 | 更适合高频 Canvas 渲染 |
| 微信小程序普通页面 | WebGL/Canvas2D 兜底 | 云端导出 | 做轻预览和编辑 |
| 低端设备 | Canvas2D 或静态帧 | 云端导出 | 牺牲实时效果，保证功能可用 |

## 3. 总体架构

```text
┌────────────────────────────────────────────────────────┐
│ 小程序端 / H5 端                                      │
│                                                        │
│  Pages                                                │
│  ├─ Home                                              │
│  ├─ AudioSelect                                       │
│  ├─ VisualEditor                                      │
│  ├─ RenderJob                                         │
│  └─ MyProjects                                        │
│                                                        │
│  Core                                                 │
│  ├─ ProjectStore                                      │
│  ├─ AudioClient                                       │
│  ├─ RenderClient                                      │
│  ├─ TemplateEngine                                    │
│  └─ PreviewRenderer                                   │
│       ├─ WebGPURenderer                               │
│       ├─ WebGL2Renderer                               │
│       └─ Canvas2DRenderer                             │
└────────────────────────────────────────────────────────┘
                         │
                         │ HTTPS / WebSocket
                         ▼
┌────────────────────────────────────────────────────────┐
│ 后端服务                                               │
│                                                        │
│  API                                                  │
│  ├─ AudioUpload API                                   │
│  ├─ AudioAnalyze API                                  │
│  ├─ Project API                                       │
│  └─ RenderJob API                                     │
│                                                        │
│  Worker                                               │
│  ├─ AudioAnalyzer                                     │
│  ├─ FrameRenderer                                     │
│  ├─ VideoEncoder(ffmpeg)                              │
│  └─ ObjectStorage                                     │
└────────────────────────────────────────────────────────┘
```

## 4. 推荐代码结构

```text
src/
  app/
    pages/
      home/
      audio-select/
      visual-editor/
      render-job/
      my-projects/
    components/
      visual-canvas/
      parameter-panel/
      timeline/
      export-button/
  core/
    audio/
      audio-client.ts
      audio-analyzer.ts
      envelope.ts
      beat-detect.ts
    project/
      project-store.ts
      project-types.ts
    template/
      template-engine.ts
      score-starfield-template.ts
      visual-types.ts
    render/
      renderer.ts
      backend-detect.ts
      frame-clock.ts
      camera.ts
      resources.ts
      webgpu/
        webgpu-renderer.ts
        webgpu-device.ts
        pipelines/
          score-plane.pipeline.ts
          particles.pipeline.ts
          postprocess.pipeline.ts
        shaders/
          score-plane.wgsl
          particles.wgsl
          postprocess.wgsl
      webgl2/
        webgl2-renderer.ts
        webgl2-context.ts
        programs/
          score-plane.program.ts
          particles.program.ts
          postprocess.program.ts
        shaders/
          score-plane.vert
          score-plane.frag
          particles.vert
          particles.frag
      canvas2d/
        canvas2d-renderer.ts
  server/
    api/
    render-worker/
      render-job-runner.ts
      frame-renderer.ts
      ffmpeg-encoder.ts
      storage.ts
```

## 5. 核心数据模型

### 5.1 项目

```ts
export type VisualProject = {
  id: string;
  ownerId: string;
  title: string;
  audioId: string;
  analysisId: string;
  templateId: "score-starfield";
  durationMs: number;
  config: VisualConfig;
  coverFrameMs?: number;
  status: "draft" | "rendering" | "exported" | "failed";
  createdAt: string;
  updatedAt: string;
};
```

### 5.2 模板配置

```ts
export type VisualConfig = {
  titleText: string;
  authorText: string;
  subtitleText: string;
  theme: "purple-gold" | "blue-white" | "green-gold" | "pink-cream";
  particleDensity: "low" | "medium" | "high";
  glowStrength: "soft" | "normal" | "strong";
  cameraSpeed: "slow" | "normal" | "fast";
  outputDuration: 15000 | 30000 | 60000 | "full";
  outputSize: "preview" | "720p" | "1080p";
};
```

### 5.3 音频分析

```ts
export type AudioAnalysis = {
  id: string;
  audioId: string;
  durationMs: number;
  sampleStepMs: number;
  rms: Float32Array;
  peak: Float32Array;
  beatTimesMs: Uint32Array;
  bands: {
    low: Float32Array;
    mid: Float32Array;
    high: Float32Array;
  };
};
```

### 5.4 渲染帧上下文

```ts
export type RenderFrameContext = {
  timeMs: number;
  deltaMs: number;
  width: number;
  height: number;
  dpr: number;
  project: VisualProject;
  analysis: AudioAnalysis;
  templateFrame: TemplateFrame;
};
```

### 5.5 模板帧数据

```ts
export type TemplateFrame = {
  camera: {
    viewProjection: Float32Array;
    position: [number, number, number];
  };
  scorePlane: {
    opacity: number;
    fog: number;
  };
  particles: ParticleInstance[];
  postprocess: {
    bloomStrength: number;
    vignette: number;
  };
};

export type ParticleInstance = {
  position: [number, number, number];
  radius: number;
  color: [number, number, number, number];
  glow: number;
  trail: number;
  voice: 0 | 1 | 2;
};
```

## 6. 音频分析实现

### 6.1 分析流程

```text
音频文件
  ↓ 解码
PCM Float32
  ↓ 分窗，默认 50ms
RMS / Peak
  ↓ FFT 或滤波器组
Low / Mid / High
  ↓ 平滑 + 局部峰值
BeatTimes
  ↓ 序列化
AudioAnalysis
```

### 6.2 MVP 算法

参数：

- `sampleRate`: 从音频解码结果读取。
- `windowMs`: 50ms。
- `hopMs`: 50ms。
- `beatMinIntervalMs`: 180ms。
- `beatThreshold`: 局部均值 + 标准差系数。

伪代码：

```ts
export function analyzePcm(samples: Float32Array, sampleRate: number): AudioAnalysisPayload {
  const windowSize = Math.round(sampleRate * 0.05);
  const frames = Math.floor(samples.length / windowSize);
  const rms = new Float32Array(frames);
  const peak = new Float32Array(frames);

  for (let i = 0; i < frames; i++) {
    let sum = 0;
    let max = 0;
    const offset = i * windowSize;

    for (let j = 0; j < windowSize; j++) {
      const value = samples[offset + j] ?? 0;
      const abs = Math.abs(value);
      sum += value * value;
      if (abs > max) max = abs;
    }

    rms[i] = Math.sqrt(sum / windowSize);
    peak[i] = max;
  }

  return {
    rms: smooth(rms, 3),
    peak,
    beatTimesMs: detectBeats(rms, 50),
    bands: estimateBands(samples, sampleRate, 50)
  };
}
```

### 6.3 频段映射

MVP 可以用简化频段：

- Low：20-250Hz，控制谱面雾光和镜头微震。
- Mid：250-2000Hz，控制暖橙和声粒子。
- High：2000-8000Hz，控制紫色旋律粒子。

如果小程序端 FFT 能力不足，频段分析放到服务端完成，小程序端只消费分析结果。

## 7. 模板引擎实现

### 7.1 乐谱星轨模板坐标系

坐标约定：

- X：谱面横向。
- Y：高度，粒子略高于谱面。
- Z：谱面纵深，镜头从近端看向远端。

画面映射：

```text
屏幕顶部     远端 Z+
             │
             │  标题层
             │
             │     谱面向远处延展
             │    /
             │   /
屏幕底部     近端 Z-
```

### 7.2 时间到空间映射

```ts
function timeToTrackZ(timeMs: number, currentTimeMs: number, speed: number): number {
  return (timeMs - currentTimeMs) * speed;
}
```

建议：

- 当前播放点附近粒子位于屏幕下半区。
- 未来 4-8 秒的粒子排在远端。
- 已经过的粒子逐渐移出近端并淡出。

### 7.3 粒子生成

```ts
function buildParticles(
  analysis: AudioAnalysis,
  currentTimeMs: number,
  config: VisualConfig
): ParticleInstance[] {
  const visibleStartMs = currentTimeMs - 1000;
  const visibleEndMs = currentTimeMs + 8000;
  const stepMs = analysis.sampleStepMs;
  const particles: ParticleInstance[] = [];

  for (let t = visibleStartMs; t <= visibleEndMs; t += stepMs) {
    const index = Math.max(0, Math.floor(t / stepMs));
    const high = analysis.bands.high[index] ?? analysis.rms[index] ?? 0;
    const mid = analysis.bands.mid[index] ?? analysis.rms[index] ?? 0;
    const beat = isNearBeat(analysis.beatTimesMs, t, 60);

    if (high > 0.08) {
      particles.push(createVoiceParticle("melody", t, currentTimeMs, high, beat, config));
    }

    if (mid > 0.06) {
      particles.push(createVoiceParticle("harmony", t, currentTimeMs, mid, beat, config));
    }
  }

  return particles;
}
```

粒子设计：

- Melody：紫白色，密集，沿左侧或中央谱线流动。
- Harmony：暖橙色，稀疏，沿右侧谱线流动。
- Beat：短时放大、亮度增加、拖尾增强。

### 7.4 谱面生成

谱面不使用静态大图，建议程序化生成：

- 五线谱：多条细线组成，使用 instanced line 或片元 shader 绘制。
- 音符纹理：可用低透明度黑色符号贴图铺在谱面上。
- 透视效果：真实 3D 平面 + 摄像机，而不是 2D 斜切。
- 光照：不做真实 PBR，使用 shader 中的径向柔光和雾化。

## 8. 渲染后端抽象

### 8.1 统一接口

```ts
export type RenderBackendType = "webgpu" | "webgl2" | "webgl1" | "canvas2d";

export interface VisualRenderer {
  readonly type: RenderBackendType;
  init(canvas: RenderCanvas, options: RendererInitOptions): Promise<void>;
  resize(width: number, height: number, dpr: number): void;
  updateProject(project: VisualProject, analysis: AudioAnalysis): void;
  render(frame: RenderFrameContext): void;
  captureFrame?(): Promise<Blob | ArrayBuffer>;
  destroy(): void;
}
```

### 8.2 渲染顺序

```text
Frame Start
  ↓
Update uniforms
  ↓
Draw background / fog
  ↓
Draw score plane
  ↓
Draw note symbols
  ↓
Draw particle trails
  ↓
Draw glowing particles
  ↓
Postprocess bloom / vignette
  ↓
Draw title overlay
  ↓
Present
```

标题层建议用 Canvas2D 或小程序原生 UI 单独覆盖，不进入 WebGPU/WebGL 主渲染，方便字体、输入、国际化和安全区适配。

## 9. WebGPU 实现

### 9.1 初始化

```ts
export class WebGPURenderer implements VisualRenderer {
  readonly type = "webgpu" as const;

  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;

  async init(canvas: HTMLCanvasElement): Promise<void> {
    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: "high-performance"
    });
    if (!adapter) throw new Error("WebGPU adapter is unavailable");

    this.device = await adapter.requestDevice();
    this.context = canvas.getContext("webgpu") as GPUCanvasContext;
    this.format = navigator.gpu.getPreferredCanvasFormat();

    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: "premultiplied"
    });

    this.createResources();
    this.createPipelines();
  }
}
```

### 9.2 GPU 资源

核心 buffer：

- `CameraUniformBuffer`：viewProjection、cameraPosition、time。
- `TemplateUniformBuffer`：theme、fog、bloom、viewport。
- `ParticleStorageBuffer`：粒子实例数组。
- `ScoreVertexBuffer`：谱面网格。
- `FullscreenTriangleBuffer`：后处理。

核心 texture：

- `sceneColorTexture`：主场景离屏颜色。
- `bloomTextureA/B`：Bloom ping-pong。
- `depthTexture`：谱面和粒子的深度。
- `noteSymbolAtlas`：音符符号图集，可选。

### 9.3 Pipeline 划分

```text
WebGPU Pipelines
  ├─ scorePlanePipeline
  │   ├─ vertex: score-plane.wgsl
  │   └─ fragment: score-plane.wgsl
  ├─ particlePipeline
  │   ├─ vertex: particles.wgsl
  │   └─ fragment: particles.wgsl
  ├─ trailPipeline
  ├─ bloomExtractPipeline
  ├─ bloomBlurPipeline
  └─ compositePipeline
```

### 9.4 WGSL 粒子示例

```wgsl
struct CameraUniforms {
  viewProjection: mat4x4<f32>,
  time: f32,
  beat: f32,
  padding: vec2<f32>,
};

struct Particle {
  position: vec4<f32>,
  color: vec4<f32>,
  params: vec4<f32>, // radius, glow, trail, voice
};

@group(0) @binding(0) var<uniform> camera: CameraUniforms;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

struct VSOut {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) local: vec2<f32>,
  @location(2) glow: f32,
};

@vertex
fn vs_main(
  @builtin(instance_index) instanceIndex: u32,
  @location(0) quad: vec2<f32>
) -> VSOut {
  let p = particles[instanceIndex];
  let radius = p.params.x;
  let world = p.position.xyz + vec3<f32>(quad.x * radius, quad.y * radius, 0.0);

  var out: VSOut;
  out.position = camera.viewProjection * vec4<f32>(world, 1.0);
  out.color = p.color;
  out.local = quad;
  out.glow = p.params.y;
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let dist = length(in.local);
  let core = smoothstep(1.0, 0.0, dist);
  let halo = smoothstep(2.0, 0.0, dist) * in.glow;
  let alpha = max(core, halo * 0.35) * in.color.a;
  return vec4<f32>(in.color.rgb * (1.0 + halo), alpha);
}
```

### 9.5 WebGPU 每帧渲染

```ts
render(frame: RenderFrameContext): void {
  this.updateUniforms(frame);
  this.uploadParticles(frame.templateFrame.particles);

  const commandEncoder = this.device.createCommandEncoder();
  const view = this.context.getCurrentTexture().createView();

  const pass = commandEncoder.beginRenderPass({
    colorAttachments: [
      {
        view,
        clearValue: { r: 0.02, g: 0.02, b: 0.025, a: 1 },
        loadOp: "clear",
        storeOp: "store"
      }
    ],
    depthStencilAttachment: this.depthAttachment
  });

  this.drawBackground(pass);
  this.drawScorePlane(pass);
  this.drawTrails(pass);
  this.drawParticles(pass);
  pass.end();

  this.runPostprocess(commandEncoder, view);
  this.device.queue.submit([commandEncoder.finish()]);
}
```

### 9.6 WebGPU 性能策略

- 粒子使用 instancing，不为每个粒子创建 draw call。
- 粒子数组使用 storage buffer，按需 `queue.writeBuffer`。
- 谱面网格静态缓存，主题切换只改 uniform。
- Bloom 分辨率使用 1/2 或 1/4，避免移动端过载。
- WebGPU device lost 时自动降级 WebGL2。
- 每帧粒子数限制：
  - 低端：300-600。
  - 标准：800-1500。
  - 高性能：2000-5000。

## 10. WebGL2 兼容实现

### 10.1 初始化

```ts
const gl = canvas.getContext("webgl2", {
  alpha: true,
  antialias: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: false
});

if (!gl) {
  throw new Error("WebGL2 is unavailable");
}
```

### 10.2 WebGL2 资源映射

| WebGPU | WebGL2 |
| --- | --- |
| uniform buffer | UBO 或普通 uniform |
| storage buffer | instance vertex attributes / texture buffer 替代 |
| render pipeline | program + VAO + render state |
| texture view | framebuffer attachment |
| command encoder | 直接调用 gl draw |
| WGSL | GLSL ES 3.00 |

### 10.3 GLSL 粒子实现

顶点：

```glsl
#version 300 es
precision highp float;

layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec3 a_position;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec4 a_params;

uniform mat4 u_viewProjection;

out vec4 v_color;
out vec2 v_local;
out float v_glow;

void main() {
  float radius = a_params.x;
  vec3 world = a_position + vec3(a_quad * radius, 0.0);
  gl_Position = u_viewProjection * vec4(world, 1.0);
  v_color = a_color;
  v_local = a_quad;
  v_glow = a_params.y;
}
```

片元：

```glsl
#version 300 es
precision highp float;

in vec4 v_color;
in vec2 v_local;
in float v_glow;

out vec4 outColor;

void main() {
  float dist = length(v_local);
  float core = smoothstep(1.0, 0.0, dist);
  float halo = smoothstep(2.0, 0.0, dist) * v_glow;
  float alpha = max(core, halo * 0.35) * v_color.a;
  outColor = vec4(v_color.rgb * (1.0 + halo), alpha);
}
```

### 10.4 WebGL2 性能策略

- 使用 `ANGLE_instanced_arrays` 兼容 WebGL1，WebGL2 直接用 `vertexAttribDivisor`。
- 避免每帧重新编译 shader。
- 避免频繁 `getParameter` / `getError`。
- 粒子实例 buffer 使用 ring buffer 或 orphaning 策略更新。
- 后处理默认只开轻量 vignette，Bloom 作为高性能选项。

## 11. Canvas2D 低端兜底

Canvas2D 只实现：

- 暗色背景。
- 2D 斜向五线谱。
- 圆形发光粒子。
- 标题层。

不实现：

- 真实 3D 透视。
- 高质量 Bloom。
- 深度雾化。
- 大量粒子。

## 12. 预览播放控制

### 12.1 FrameClock

```ts
export class FrameClock {
  private rafId = 0;
  private lastTime = 0;
  private playing = false;

  start(callback: (timeMs: number, deltaMs: number) => void): void {
    this.playing = true;

    const tick = (now: number) => {
      if (!this.playing) return;
      const delta = this.lastTime ? now - this.lastTime : 16.67;
      this.lastTime = now;
      callback(now, Math.min(delta, 50));
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.playing = false;
    cancelAnimationFrame(this.rafId);
  }
}
```

### 12.2 音画同步

预览时以音频播放时间为主时钟：

```ts
const currentTimeMs = audio.currentTime * 1000;
renderer.render(buildFrame(currentTimeMs));
```

不要用 `requestAnimationFrame` 自己累加时间作为主时钟，否则暂停、拖动、后台恢复后容易漂移。

## 13. 云端导出实现

### 13.1 为什么导出放云端

原因：

- 小程序端长时间编码 MP4 不稳定。
- WebGPU/WebGL 渲染帧读取会占用大量内存。
- 云端可控 ffmpeg 版本、输出规格、失败重试和对象存储。

### 13.2 导出任务流程

```text
POST /api/render-jobs
  ↓
创建任务 rendering
  ↓
拉取 project + audio + analysis
  ↓
FrameRenderer 逐帧渲染 PNG 或 raw frame
  ↓
ffmpeg 合成视频和音频
  ↓
上传对象存储
  ↓
任务 exported
```

### 13.3 ffmpeg 合成命令

PNG 序列方案：

```bash
ffmpeg \
  -framerate 30 \
  -i frames/%06d.png \
  -i input.m4a \
  -shortest \
  -c:v libx264 \
  -pix_fmt yuv420p \
  -preset medium \
  -crf 20 \
  -c:a aac \
  -b:a 128k \
  output.mp4
```

raw frame 方案：

```bash
ffmpeg \
  -f rawvideo \
  -pix_fmt rgba \
  -s 720x1280 \
  -r 30 \
  -i pipe:0 \
  -i input.m4a \
  -shortest \
  -c:v libx264 \
  -pix_fmt yuv420p \
  -c:a aac \
  output.mp4
```

### 13.4 服务端渲染选择

优先级：

1. Node + headless Chromium + WebGPU/WebGL2：复用前端 renderer，但部署复杂。
2. Node + headless Chromium + WebGL2：稳定性更高，适合 MVP。
3. Native renderer：Rust/wgpu 或 C++，长期性能最好，但研发成本高。
4. CPU Canvas renderer：只作为兜底导出。

MVP 建议：

- 预览端实现 WebGPU + WebGL2。
- 云端先用 headless Chromium WebGL2 渲染，保证上线。
- WebGPU 云端渲染作为增强能力，在稳定后切换。

## 14. API 设计

### 14.1 上传音频

```http
POST /api/audio/upload
Content-Type: multipart/form-data
```

响应：

```json
{
  "audioId": "aud_xxx",
  "durationMs": 77350,
  "format": "aac",
  "url": "https://..."
}
```

### 14.2 分析音频

```http
POST /api/audio/analyze
Content-Type: application/json
```

请求：

```json
{
  "audioId": "aud_xxx",
  "sampleStepMs": 50
}
```

响应：

```json
{
  "analysisId": "ana_xxx",
  "durationMs": 77350,
  "sampleStepMs": 50,
  "rmsUrl": "https://...",
  "bandsUrl": "https://...",
  "beatTimesUrl": "https://..."
}
```

### 14.3 创建项目

```http
POST /api/projects
Content-Type: application/json
```

请求：

```json
{
  "audioId": "aud_xxx",
  "analysisId": "ana_xxx",
  "templateId": "score-starfield",
  "config": {
    "titleText": "Rush e",
    "authorText": "zhiyudexiaoqiu",
    "subtitleText": "Healing Music",
    "theme": "purple-gold",
    "particleDensity": "medium",
    "glowStrength": "normal",
    "cameraSpeed": "normal",
    "outputDuration": "full",
    "outputSize": "720p"
  }
}
```

### 14.4 创建导出任务

```http
POST /api/render-jobs
Content-Type: application/json
```

请求：

```json
{
  "projectId": "proj_xxx",
  "output": {
    "width": 720,
    "height": 1280,
    "fps": 30,
    "format": "mp4"
  }
}
```

响应：

```json
{
  "jobId": "job_xxx",
  "status": "rendering"
}
```

### 14.5 查询导出任务

```http
GET /api/render-jobs/job_xxx
```

响应：

```json
{
  "jobId": "job_xxx",
  "status": "exported",
  "progress": 100,
  "videoUrl": "https://..."
}
```

## 15. 性能预算

### 15.1 预览端

| 档位 | 分辨率 | FPS | 粒子数 | Bloom | 目标设备 |
| --- | --- | --- | --- | --- | --- |
| Low | 360x640 | 24 | 300 | 关闭 | 低端机 |
| Medium | 540x960 | 30 | 1000 | 1/4 分辨率 | 主流手机 |
| High | 720x1280 | 30 | 2500 | 1/2 分辨率 | 高端手机/H5 |

### 15.2 导出端

| 规格 | 分辨率 | FPS | 目标耗时 |
| --- | --- | --- | --- |
| Preview | 360x640 | 24 | 30s 内 |
| Standard | 720x1280 | 30 | 90s 内 |
| HD | 1080x1920 | 30 | 180s 内 |

## 16. 降级策略

```text
WebGPU
  ↓ device unavailable / lost / performance low
WebGL2
  ↓ context unavailable
WebGL1
  ↓ shader unsupported
Canvas2D
  ↓ still unavailable
静态封面 + 云端导出
```

降级规则：

- WebGPU 初始化失败：自动切 WebGL2。
- WebGPU device lost：提示“已切换兼容模式”，项目不丢失。
- FPS 连续 5 秒低于 18：降低粒子密度并关闭 Bloom。
- 内存压力：缩小 render target 到 0.75 倍。
- 后台恢复：重建 GPU resources。

## 17. 测试方案

### 17.1 单元测试

- 音频 RMS 计算。
- Beat detection。
- 时间到空间映射。
- 主题色转换。
- 粒子生成数量限制。
- API payload 校验。

### 17.2 渲染快照测试

准备固定音频分析 fixture：

```text
fixtures/
  rush-e-analysis.json
  project-purple-gold.json
```

测试方式：

- 固定时间点：0s、8s、28s、38s、51s、75s。
- 渲染输出 PNG。
- 比较图像 hash 或像素差异阈值。

### 17.3 设备测试

覆盖：

- iPhone 高端机。
- iPhone 中端机。
- Android 高端机。
- Android 中低端机。
- 微信开发者工具。
- Chrome/Edge/Safari H5。

验证：

- 初始化后端是否正确。
- 预览 FPS。
- 参数修改响应。
- 后台恢复。
- 导出任务完成率。
- 音画同步。

## 18. 安全与合规

音频版权：

- 上传前提示用户确认拥有使用权。
- 素材库音乐必须有授权。
- 导出视频带用户责任提示。

内容安全：

- 标题、作者名做敏感词和长度校验。
- 上传文件限制格式、大小、时长。
- 导出文件设置过期时间和访问权限。

隐私：

- 用户音频默认私有。
- 分享生成公开链接前需用户确认。
- 删除项目时同步清理音频、分析文件和导出视频。

## 19. 开发里程碑

### M1：技术验证

- WebGPU renderer 初始化。
- WebGL2 renderer 初始化。
- 粒子 instancing demo。
- 音频 RMS/peak 分析。
- 使用参考视频音频生成基本粒子流。

### M2：MVP 预览

- 完成乐谱星轨模板。
- 完成播放、暂停、拖动。
- 完成主题、标题、粒子密度设置。
- 完成 Canvas UI 集成。

### M3：云端导出

- 完成 render job API。
- 完成 frame renderer。
- 完成 ffmpeg 合成。
- 完成对象存储和下载。

### M4：小程序集成

- 完成音频上传。
- 完成项目保存。
- 完成我的作品。
- 完成分享和保存相册。

### M5：性能优化与灰度

- WebGPU/WebGL2 自动降级。
- 低端设备流畅模式。
- 渲染快照测试。
- 小规模灰度发布。

## 20. 关键实现清单

渲染：

- `VisualRenderer` 抽象。
- `WebGPURenderer`。
- `WebGL2Renderer`。
- `Canvas2DRenderer`。
- `ScoreStarfieldTemplate`。
- `ParticleSystem`。
- `PostprocessBloom`。

音频：

- `AudioUploadClient`。
- `AudioAnalyzer`。
- `EnvelopeExtractor`。
- `BeatDetector`。
- `AnalysisSerializer`。

后端：

- `RenderJobService`。
- `RenderWorker`。
- `FrameRenderer`。
- `FfmpegEncoder`。
- `ObjectStorageClient`。

产品：

- 音乐选择页。
- 可视化编辑页。
- 导出任务页。
- 我的作品页。

## 21. 参考资料

- WebGPU W3C Specification: https://www.w3.org/TR/webgpu/
- MDN WebGPU API: https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API
- MDN GPU Interface: https://developer.mozilla.org/en-US/docs/Web/API/GPU
- Chrome WebGPU Overview: https://developer.chrome.com/docs/web-platform/webgpu/overview
