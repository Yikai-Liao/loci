---
title: FluidSynth Dattorro 混响的块处理优化
description: 用动画和声音看懂回声、板式混响与 FluidSynth 的 Dattorro 分块优化。
status: draft
kind: proposal
updated: 2026-12-03
---

:::tldr
敲击声只持续一瞬，板式混响会在后面留下由许多细小回声叠成的尾音。Dattorro 用数字延迟和反馈生成这段尾音。<mark>这个补丁改变生成尾音的计算顺序，让程序能成批处理样本。</mark>
:::

## 先看动画

::embed[46 秒动画。先听规则回声，再看两条反馈支路怎样生成尾音，最后比较逐帧和按阶段计算的顺序]{src="/embeds/design/audio/fluidsynth-dattorro/animation.html" height=490 caps="theme,frame"}

## 先听一声敲击

敲一下金属薄板，手已经离开，板还会振动一会儿。板式混响追求的就是这种密集、逐渐消失的尾音。Dattorro 在 1997 年发表了一套用数字信号处理模拟这种效果的方法，FluidSynth 实现了这套结构。 [论文图 1 与 §1.3](https://nagasm.org/ASL/Sketch14/fig5/EffectDesignPart1.pdf#page=3)

::embed[试听同一次短响的干声、以 250 毫秒为间隔的规则回声，以及 FluidSynth Dattorro 生成的立体声混响尾音]{src="/embeds/design/audio/fluidsynth-dattorro/listen.html" height=310 caps="theme,frame"}

**干声**是送入效果器之前的信号，**湿声**是效果器生成的声音。第三段只播放湿声，所以更容易听见尾音。它由补丁前的 FluidSynth Dattorro 引擎生成，三段各自调整到相同的峰值，方便试听。 [试听使用的基线实现](https://github.com/FluidSynth/fluidsynth/blob/5f606c30a5b4ebab2521bf8e9057026af9ad7dcf/src/rvoice/fluid_rev_dattorro.cpp)

## 回声是怎么做出来的

**延迟线**会把声音暂存一会儿。设延迟是 250 毫秒，那么一声敲击在 250 毫秒后会从延迟线出来。把延迟后的信号减半，一份加到原声，一份送回延迟线。送回去再处理就是**反馈**。声音每轮都要再等 250 毫秒，振幅再减半。

| 敲击后经过的时间 | 听到的声音 | 相对振幅 |
| --- | --- | ---: |
| 0 ms | 原始敲击 | 1 |
| 250 ms | 第一声回声 | 1/2 |
| 500 ms | 第二声回声 | 1/4 |
| 750 ms | 第三声回声 | 1/8 |

第二段试听用的就是这个规则。回声的间隔很整齐，每一声都听得出来。要得到板式混响的连续感，就要在不同时间产生很多更密的回声。

## Dattorro 怎样把回声变成混响

信号先经过一小段**预延迟**和一层带宽滤波，再经过四个**扩散器**。每个扩散器内部有自己的短延迟，它把一次短响分散到多个时刻。几级串起来，进入反馈回路时已经是一串细小的响应。代码里用来做扩散的这种滤波器叫**全通滤波器**。 [Dattorro §1.3.1 与 §1.3.3](https://nagasm.org/ASL/Sketch14/fig5/EffectDesignPart1.pdf#page=4)

接下来，信号进入两条首尾相接的支路，在两边来回传递。它们共同组成论文里的 **Tank**，也就是让声音反复循环的部分。两边有不同长度的延迟，经过回路时信号会变弱，**阻尼**还会让高频更快衰减。这样，即使输入已经归零，先前存进延迟线的声音还会继续流出来，形成尾音。 [Dattorro §1.3.2](https://nagasm.org/ASL/Sketch14/fig5/EffectDesignPart1.pdf#page=4)

```mermaid
flowchart TD
    I["一次短响"] --> A["预延迟、滤波、扩散"]
    A --> B["左侧支路"]
    A --> C["右侧支路"]
    B -->|延迟后送到右边| C
    C -->|延迟后送回左边| B
    B --> O["多处取样，混成左右湿声"]
    C --> O
```

**tap** 是延迟线里的一个读取位置。可以把它想成在同一段历史声音中，分别取稍早、再早一点的值。FluidSynth 给左、右输出各选七个位置，有的相加，有的相减。两个声道取的位置不同，于是同一声输入可以产生立体声的混响尾音。 [论文表 2](https://nagasm.org/ASL/Sketch14/fig5/EffectDesignPart1.pdf#page=6)

## 从原理到补丁

数字音频里，程序按固定间隔读写声音。以 44.1 kHz 为例，每秒有 44,100 帧，64 帧大约是 1.45 毫秒。延迟线里的声音往往已经存了几十毫秒。**如果接下来这 1.45 毫秒所需的旧值已经在缓冲区里，程序就可以让同一级先算完这批样本，再交给下一级。** 后面的环形缓冲区演示会展示这个条件何时成立。

这就是补丁的出发点。候选 `f8d0dabd` 相对基线 `5f606c30` 改两个文件，+194 / −96 行。代码评审重点是短延迟、跨环尾和左右反馈相差一帧时的读写顺序。 [完整补丁](https://github.com/Yikai-Liao/fluidsynth/compare/5f606c30a5b4ebab2521bf8e9057026af9ad7dcf...f8d0dabd00843e203f8ce116459ce5f37206ce08)

## 逐帧实现的依赖在哪里

基线每次循环处理一帧。从输入一路做到末级混音，更新每条环形延迟线的游标和缓存输出，再处理下一帧。把这个外层循环的多帧直接放进 SIMD，编译器会同时遇到游标回绕、低通的逐帧反馈、左右 Tank 的读后写关系。 [基线逐帧循环](https://github.com/FluidSynth/fluidsynth/blob/5f606c30a5b4ebab2521bf8e9057026af9ad7dcf/src/rvoice/fluid_rev_dattorro.cpp#L180-L248)

## 1. 先确定一个子块能有多长

以长度为 `N` 的延迟线为例。本块从游标 `c` 开始写，处理 `B` 帧时会依次访问 `c, c+1, …, c+B-1`，下标按 `N` 回绕。若 `B ≤ N`，每格在本块最多写一次，全通或普通延迟线在写该格前总能取到它原来的值。即使游标靠近尾部，也只需拆成尾部和开头两段。

输出 tap 多一个约束。逐帧路径先推进游标再读 tap，若原偏移为 `t`，第 `j` 帧实际读的是 `(c + j + t + 1) % N`。令 `k = (t + 1) % N`，就得到下面的块长规则。

| tap 情况 | 子块上界 | 原因 |
| --- | --- | --- |
| `k = 0` | `N` | 每帧读自己刚写入的位置。整块写完后，该位置仍是这帧的值。 |
| `0 < k < N` | `min(k, N-k)` | 在环的两个方向上都留出空间，使旧 tap 的读取区间和本块的写入区间不相交。 |

这个上界足以保持逐帧结果。创建混响时，`setup()` 取 `FLUID_BUFSIZE`、各延迟线长度及各 tap 上界的最小值。44.1 kHz 用完整 64 帧，8 kHz 的最短输入全通只有 29 帧，同一个内核把 64 帧分成 `29 + 29 + 6`。 [上界计算](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L171-L212)

### 动手试一次跨环尾

起始游标为 6、tap 偏移为 3、请求 4 帧时，长度为 8 的环最多取 3 帧。写区间是 `[6, 7] + [0]`，读区间是 `[1, 2, 3]`。强行做 4 帧会先覆盖第 1 格，让第一帧读到未来写入的值。把 tap 拖到 0，可以看到同一帧读取自己刚写入的值。

::embed[调整环形缓冲区的游标、tap 偏移和请求块长，比较逐帧读、按安全上界分块和强行用请求长度的输出]{src="/embeds/design/audio/fluidsynth-dattorro/ring.html" height=440 caps="theme,frame"}

## 2. 按阶段处理，保留左右反馈相差的一帧

`process<MIX>()` 将传入的 64 帧交给一个或多个 `process_block<MIX>()`。子块使用两个定长 float 工作数组。预延迟复用 `predelay.process()`，和带宽低通逐帧推进。输入的四级全通各自处理完子块，再将扩散后的信号分给左右 Tank。 [子块入口和输入扩散](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L224-L264)

```mermaid
flowchart LR
    I["单声道发送"] --> P["预延迟与带宽低通"]
    P --> A["四级输入全通"]
    A --> F["从旧环缓冲预取左右反馈"]
    F --> S["左右 Tank 各做第一级全通与延迟"]
    S --> D["同一循环推进两份阻尼状态"]
    D --> T["左右 Tank 各做第二级全通与延迟"]
    T --> O["每侧七个 tap 求和"]
    O --> M["立体声湿声混合"]
    class F key
```

基线在同一帧里先推进左 Tank 再推进右 Tank。左侧读的是右侧**上一帧**退出末级延迟时的值，右侧读的是左侧**当前帧**退出末级延迟时的值。因此候选在写 Tank 前从两条旧环中取反馈，左侧首帧直接用上一子块留下的缓存值。 [交叉反馈的实现](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L262-L283)

| 子块内的帧 | 左侧取右 Tank 的末级输出 | 右侧取左 Tank 的末级输出 |
| --- | --- | --- |
| 0 | 前一块缓存的末样本 | 旧环从游标起第 0 格 |
| 1 | 旧环从游标起第 0 格 | 旧环从游标起第 1 格 |
| 2 | 旧环从游标起第 1 格 | 旧环从游标起第 2 格 |

两个阻尼低通各有一份历史状态。将左右计算放在同一个循环里给处理器两条独立的递推链，允许重叠执行；同一侧的第 `i+1` 帧仍需等第 `i` 帧。两份状态在子块后各自写回。 [阻尼循环](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L285-L295)

## 3. 把热循环变成连续内存上的运算

### 普通延迟与全通

`fluid_dattorro_delay_span()` 返回当前连续段的指针和可用长度。`fluid_dattorro_apply_delay()` 用它把工作数组和延迟线配对遍历，并返回下一游标。普通延迟将两格交换，全通对每对值执行下面的计算。生产代码中普通延迟和全通各自更新自己的游标与末样本缓存，预读反馈时只遍历。 [连续段与全通实现](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L64-L124)

```cpp
// 教学缩写。input 和 delayed 指向本段的连续内存。
for (int i = 0; i < count; ++i)
{
    const float w = input[i] + delayed[i] * feedback;
    input[i] = delayed[i] - w * feedback;
    delayed[i] = w;
}
```

这里每次迭代用不同的两个数组元素。环回检查移到了段边界，同次迭代内的 `w → output` 依赖仍在，但不同帧的 `w` 可以同时计算。x64 的打包指令或 NEON 可以在一个向量中处理多个 float 帧。这个 SIMD 方向沿时间轴，整个过程仍在一个线程执行。

### 输出 tap 与湿声

`output_taps()` 把每条 tap 的源延迟线和时间放在同一条记录里。渲染时七条 tap 以最早到环尾的一条作为公共连续段的终点。段内按原来的加减顺序计算每帧的七项和；向量的每个 lane 对应一帧。完成左右各自的和之后，用原有的 `wet1`、`wet2` 交叉混合，`MIX` 决定累加还是覆盖。 [tap 映射](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L126-L149) · [tap 和湿声循环](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L297-L331)

::::options[补丁如何收敛]
:::option[统一子块、每侧独立求和]{chosen}
短延迟通过缩短子块处理。每侧保留一个七路 tap 循环。具名的连续段结构支持 C++11，预延迟和扩散系数继续复用易读的现有写法。
:::
:::option[64 帧快路径加逐帧回退]
早期版本在低采样率回退到完整的逐帧实现，两套渲染路径需要同时审查和维护，生产代码净增 200 行。
:::
:::option[左右 tap 与湿声合成一个循环]
原型少 7 行，但在当时的 float 独立混响测试中回退约 15%。候选保留每侧独立求和和最后的立体声混合。
:::
::::

## 4. 计时告诉了我们什么

最早的 Linux GCC 独立内核实验，是 double 耗时下降 41.4%、float 下降 46.2% 的出处。给上游和当时的初版同时加 `-fno-tree-vectorize`，两组区间都跨零。这个结果对应早期的双路径实现。下面的消融针对当前提交，单独关掉候选的热点循环向量化。

### Windows x64 的向量化消融

同一可执行文件在 Compiler Explorer 的 Windows x64 执行器上交错跑 12 轮，上游、候选，以及只用 `#pragma loop(no_vector)` 关掉候选热点循环向量化的第三组。MSVC 19.44，`/O2 /fp:precise`。分母为每列标题中的对照耗时。 [MSVC 循环 pragma](https://learn.microsoft.com/en-us/cpp/preprocessor/loop?view=msvc-160)

| 接口精度 | 正常候选对上游 | 禁用热点 SIMD 的候选对上游 | 正常候选对禁用热点 SIMD 的候选 |
| --- | ---: | ---: | ---: |
| float | 53.25% | 32.16% | 31.09% |
| double | 50.70% | 30.73% | 28.83% |

数字是独立 Dattorro 耗时下降比例。禁用这些循环的向量化后，分块版本仍有收益，包含调度和寻址改变的综合效果。同代码的消融显示 SIMD 又省下约三成剩余耗时。两列的基准分母不同。Dattorro 内部延迟和滤波状态都用 float，构建精度会改变外部接口及最终混合。 [12 轮原始计时](../../../embeds/design/audio/fluidsynth-dattorro/windows-x64.csv)

### Linux x64 的整曲渲染

同一候选与上游在 Ryzen 7 8845H 上交错跑，GCC 16.2.1、`-O3`、OpenMP 关闭。固定一个逻辑核、44.1 kHz、GeneralUser GS 2.0.1、默认插值，混响与合唱开启。每首每种精度 8 个完整配对，统计纯渲染 CPU 时间，括号为配对 bootstrap 95% 区间。

| 曲目 | float 耗时下降 | double 耗时下降 |
| --- | ---: | ---: |
| All The Small Things | 5.22% [3.37%, 7.71%] | 1.21% [−0.28%, 2.69%] |
| J-cycle | 4.13% [2.53%, 6.56%] | 1.96% [−0.76%, 4.48%] |

两首的 float 收益可见，double 在本轮噪声下仍跨零。完整渲染还要处理声部插值、包络、滤波、混音和合唱，独立混响的耗时降幅只对应其中一环。 [64 条原始计时](../../../embeds/design/audio/fluidsynth-dattorro/linux-x64.csv)

### 哪些工具链能发出向量指令

| 证据 | 观察 |
| --- | --- |
| 36 个版本与精度组合 | x64、ARM64 上，测试覆盖 GCC 9.5 起、Clang 10 起、MSVC 19.29 起。全通和 tap 都有打包浮点运算。MSVC 19.29 和 19.36 的 Windows ARM64 double 末级混音仍走标量，19.44 发出 NEON。 |
| 显式 Armv8-A / Armv9-A | GCC 15.3 和 Clang 22.1.8 交叉编译，两种精度的三处循环都有 SIMD。Armv8-A 生成 NEON，Armv9-A 生成 SVE 指令。 |
| macOS Intel / Apple Silicon | LLVM 交叉生成的 Mach-O 目标汇编在三处热点都可见 SIMD。Apple Clang 原生构建、macOS 和 ARM 原生计时待测。 |
| ARMv7-A | GCC 15.3 在原浮点选项下仍标量执行 tap 加减。单独加 `omp simd` 并启用 `-fopenmp-simd` 后相同。候选保留自动向量化。 |

[36 组汇编归因矩阵](../../../embeds/design/audio/fluidsynth-dattorro/compiler-matrix.csv) · [GCC AArch64 架构选项](https://gcc.gnu.org/onlinedocs/gcc/AArch64-Options.html) · [GCC ARM32 浮点选项](https://gcc.gnu.org/onlinedocs/gcc/ARM-Options.html)

## 5. 正确性与回归边界

- GCC 项目测试 float 和 double 各 55 项通过。上游、前一精简版和当前候选在 8 组完整或截取的合成器渲染中帧数及 PCM SHA-256 一致，包含 44.1 kHz 的两首整曲及 8/96 kHz 片段。 [PCM 记录](../../../embeds/design/audio/fluidsynth-dattorro/pcm.csv)
- 独立 Dattorro 对照覆盖 `processmix` 和 `processreplace`。精简阶段另外检查了短子块、回绕、重置和 15 个采样率。当前候选在 Windows x64 和 QEMU Linux ARM64 上分别对比 8、44.1、96 kHz 的湿声，float 和 double 均逐位一致。
- 创建实例时用所选采样率计算延迟长度、tap 偏移和块上限。基线的 Dattorro `samplerate_change()` 已返回 `FLUID_FAILED`，当前代码沿用此行为。废弃的公开 `fluid_synth_set_sample_rate()` 在基线也已是空操作。 [Dattorro 采样率入口](https://github.com/Yikai-Liao/fluidsynth/blob/f8d0dabd00843e203f8ce116459ce5f37206ce08/src/rvoice/fluid_rev_dattorro.cpp#L401-L405) · [公开 API](https://github.com/FluidSynth/fluidsynth/blob/5f606c30a5b4ebab2521bf8e9057026af9ad7dcf/src/synth/fluid_synth.c#L3836-L3862)

:::risk[需要守住的两条边界]
任何新 tap 都要用相同的游标约定计算偏移和子块上界。任何反馈重排都要保留左右相差一帧的取值关系。越过其中一个边界会改变湿声，即使默认采样率的性能测试仍然通过。性能评审应使用目标机上的完整渲染配对结果，避免把独立内核数字用作整曲收益。
:::

## 工程先例

TI 的延迟音效应用笔记用延迟长度约束块长，并演示混响如何批量读写延迟状态。pyFDN 也将处理子块限制在最短反馈延迟以内。PortAudio 的环形缓冲实现展示了同样的连续区间拆法。 [TI SPRAAA5 §2.3–2.4](https://www.ti.com/lit/an/spraaa5/spraaa5.pdf#page=9) · [pyFDN 分块实现](https://github.com/artificial-audio/pyFDN/blob/fb46ce292533e923f3159599a012286de0a9b8f3/src/pyFDN/translate/dss_to_td.py#L74-L89) · [PortAudio 连续段](https://github.com/PortAudio/portaudio/blob/e8138474e338f545361065776a30878022c26106/src/common/pa_ringbuffer.c#L154-L183)
