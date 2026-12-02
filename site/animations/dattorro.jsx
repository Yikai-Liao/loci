// Regenerate in a scratch npm project with esbuild@0.28.1, react@19.3.1, react-dom@19.3.1,
// remotion@4.0.548, and @remotion/player@4.0.548:
// Copy this file there and run esbuild dattorro.jsx --bundle --minify --format=iife --legal-comments=eof.
// Write the output to site/public/embeds/design/audio/fluidsynth-dattorro/animation.js.
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Player } from '@remotion/player';
import { AbsoluteFill, Html5Audio, Sequence, interpolate, useCurrentFrame } from 'remotion';

const fps = 24;
const chapters = [0, 12, 30, 46];
const chapterLabels = ['回声', '板式混响', '分块优化'];
const totalFrames = chapters.at(-1) * fps;
const ink = 'var(--dl-ink)';
const muted = 'var(--dl-ink-soft)';
const surface = 'var(--dl-surface)';
const line = 'var(--dl-border)';
const blue = 'var(--dl-pen-blue)';
const red = 'var(--dl-pen-red)';

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' };
const fade = (time, start, duration = 0.35) => interpolate(time, [start, start + duration], [0, 1], clamp);
const point = (left, top, width, height) => ({ position: 'absolute', left, top, width, height });

function Slide({ title, caption, children }) {
  return (
    <AbsoluteFill style={{
      color: ink,
      backgroundColor: 'var(--dl-paper)',
      backgroundImage: 'radial-gradient(var(--dl-dot) 1.5px, transparent 1.5px)',
      backgroundSize: '34px 34px',
      fontFamily: 'var(--dl-font-hand)',
    }}>
      <header style={{ ...point(64, 35, 1152, 80), fontSize: 58, fontWeight: 750 }}>
        <span style={{
          boxShadow: '0 3px 0 var(--dl-pen-blue), 0 6px 0 var(--dl-paper), 0 8px 0 var(--dl-pen-red)',
        }}>{title}</span>
      </header>
      <main style={point(64, 142, 1152, 420)}>{children}</main>
      <footer style={{
        ...point(64, 594, 1152, 94), display: 'flex', alignItems: 'center',
        borderTop: `2px dashed ${line}`, color: ink, fontSize: 35,
      }}>
        {caption}
      </footer>
    </AbsoluteFill>
  );
}

function Track({ title, top, hits, clock, color }) {
  const width = 835;
  const scale = width / 1.06;
  return (
    <div style={point(12, top, 1130, 130)}>
      <div style={{ ...point(0, 31, 221, 45), fontSize: 34, color }}>{title}</div>
      <div style={{ ...point(233, 81, width + 16, 2), background: line }} />
      {hits.map(({ time, gain, label }) => (
        <div key={time} style={{
          ...point(233 + time * scale, 0, 0, 130), color,
          opacity: fade(clock, time, 0.10),
        }}>
          <div style={{
            ...point(-4, 81 - 69 * gain, 8, 69 * gain), background: color, borderRadius: 10,
          }} />
          <div style={{ ...point(-48, 93, 96, 35), textAlign: 'center', fontSize: 30 }}>{label}</div>
        </div>
      ))}
      {clock >= 0 && clock < 1.06 && (
        <div style={{ ...point(233 + clock * scale, 5, 2, 84), background: line }} />
      )}
    </div>
  );
}

function Echo() {
  const time = useCurrentFrame() / fps;
  return (
    <Slide title="一声敲击，怎样变成回声？" caption={
      time < 4 ? '干声只响一次，后面是静音。'
        : time < 7 ? '每隔 250 毫秒，能听见一次更轻的重复。'
          : '把减弱后的声音再送回延迟线，这就叫反馈。'
    }>
      <Track title="干声" top={12} hits={[{ time: 0, gain: 1, label: '1' }]} clock={time - 1.05} color={blue} />
      <Track title="加上回声" top={171} hits={[1, 0.5, 0.25, 0.125, 0.0625].map((gain, i) => ({
        time: i * 0.25, gain, label: i === 0 ? '1' : `1/${2 ** i}`,
      }))} clock={time - 4.05} color={red} />
      <div style={{
        ...point(246, 338, 788, 67), opacity: fade(time, 6.7), display: 'flex', alignItems: 'center',
        justifyContent: 'space-between', gap: 20, color: muted, fontSize: 35,
      }}>
        <strong style={{ color: red }}>等 250 毫秒</strong><span>→</span>
        <strong style={{ color: red }}>振幅减半</strong><span>→</span>
        <strong style={{ color: red }}>送回延迟线</strong>
      </div>
      <Sequence from={24} durationInFrames={50} layout="none">
        <Html5Audio src="./dry.wav" />
      </Sequence>
      <Sequence from={96} durationInFrames={50} layout="none">
        <Html5Audio src="./echo.wav" />
      </Sequence>
    </Slide>
  );
}

function Dot({ x, y, color, size = 17, opacity = 1 }) {
  return (
    <div style={{
      ...point(x - size / 2, y - size / 2, size, size), borderRadius: '50%',
      background: color, opacity,
    }} />
  );
}

function segment(x1, y1, x2, y2) {
  return {
    ...point(x1, y1, Math.hypot(x2 - x1, y2 - y1), 2),
    background: line, transformOrigin: '0 50%',
    transform: `rotate(${Math.atan2(y2 - y1, x2 - x1)}rad)`,
  };
}

function Box({ x, y, width, height = 63, children, color = ink }) {
  return (
    <div style={{
      ...point(x, y, width, height), color,
      background: surface, border: '2px solid var(--dl-border-strong)',
      borderRadius: 'var(--dl-radius-box)', boxShadow: 'var(--dl-shadow-sm)',
      display: 'grid', placeItems: 'center', fontSize: 32, whiteSpace: 'nowrap',
    }}>{children}</div>
  );
}

const leftY = 140;
const rightY = 262;
const leftRoute = [[567, leftY], [823, leftY], [823, rightY], [783, rightY]];
const rightRoute = [[567, rightY], [503, rightY], [503, leftY], [567, leftY]];
const tankPulseCount = 42;
const tapRoutes = [
  { x: 801, fromY: leftY, toY: leftY, color: blue },
  { x: 816, fromY: rightY, toY: leftY, color: blue },
  { x: 816, fromY: leftY, toY: rightY, color: red },
  { x: 801, fromY: rightY, toY: rightY, color: red },
];

function PulseRoute({ vertices, phase, color }) {
  if (phase < 0) return null;
  const pass = Math.floor(phase);
  const path = pass % 2 === 0 ? vertices : (vertices === leftRoute ? rightRoute : leftRoute);
  const t = (phase % 1) * (path.length - 1);
  const index = Math.floor(t);
  const [x1, y1] = path[index];
  const [x2, y2] = path[index + 1];
  const part = t - index;
  const level = 0.80 ** pass;
  return <Dot x={x1 + (x2 - x1) * part} y={y1 + (y2 - y1) * part} color={color} size={10 + 10 * level} opacity={level} />;
}

function Tank() {
  const time = useCurrentFrame() / fps;
  return (
    <Slide title="把规则的回声打散" caption={
      time < 4.2 ? '扩散器把一次短响分散到多个时刻。'
        : time < 9 ? '两条支路来回送信号，每次循环都弱一点。'
          : time < 12 ? '从延迟线上不同位置取样，两边各取七处。'
            : '听真实 Dattorro 生成的湿声：很多错开的回声叠成了尾音。'
    }>
      <div style={segment(150, 201, 203, 201)} />
      <div style={segment(397, 201, 472, 201)} />
      <div style={segment(472, 140, 472, 262)} />
      <div style={segment(472, 140, 570, 140)} />
      <div style={segment(472, 262, 570, 262)} />
      {[leftRoute, rightRoute].flatMap((route, i) => route.slice(1).map(([x, y], j) => (
        <div key={`${i}-${j}`} style={segment(...route[j], x, y)} />
      )))}
      <Box x={4} y={168} width={150}>短响</Box>
      <Box x={203} y={168} width={194} color={blue}>输入扩散</Box>
      <Box x={567} y={110} width={216} color={blue}>左侧延迟</Box>
      <Box x={567} y={232} width={216} color={red}>右侧延迟</Box>
      <div style={{ ...point(538, 28, 280, 53), fontSize: 29, textAlign: 'center', color: muted }}>
        交叉反馈回路 · Tank
      </div>
      {tapRoutes.map(({ x, fromY, toY, color }, index) => {
        const opacity = fade(time, 8.65);
        const progress = Math.max(0, ((time - 9) * 0.6 + index * 0.15) % 1);
        return (
          <React.Fragment key={index}>
            <div style={{ ...segment(x, fromY, 928, toY), opacity }} />
            <Dot x={x} y={fromY} size={11} color={color} opacity={opacity} />
            <Dot x={x + (928 - x) * progress} y={fromY + (toY - fromY) * progress}
              size={13} color={color} opacity={opacity} />
          </React.Fragment>
        );
      })}
      <div style={{ ...point(921, 92, 224, 224), opacity: fade(time, 8.65) }}>
        <Box x={0} y={15} width={220} color={blue}>左声道湿声</Box>
        <Box x={0} y={137} width={220} color={red}>右声道湿声</Box>
      </div>
      {time < 4.2 && Array.from({ length: 7 }, (_, index) => {
        const progress = (time - 0.8 - index * 0.22) / 2.1;
        if (progress < 0 || progress > 1) return null;
        return <Dot key={index} x={131 + progress * 365} y={201} color={blue} size={17 - index} />;
      })}
      {time >= 4.2 && Array.from({ length: tankPulseCount }, (_, index) => (
        <PulseRoute key={index} vertices={index % 2 === 0 ? leftRoute : rightRoute}
          phase={(time - 4.2 - index * 0.21) / 1.32} color={index % 2 === 0 ? blue : red} />
      ))}
      <div style={{
        ...point(160, 350, 835, 70), color: muted, fontSize: 31, textAlign: 'center',
        opacity: fade(time, 9),
      }}>图中标出部分取样点，左右声道各自混合</div>
      <Sequence from={12 * fps} durationInFrames={50} layout="none">
        <Html5Audio src="./plate-wet.wav" />
      </Sequence>
    </Slide>
  );
}

const stageLabels = ['输入扩散', '反馈回路', '混响输出'];
const demoFrames = ['第 1 帧', '第 2 帧', '第 3 帧', '第 4 帧'];

function Schedule() {
  const time = useCurrentFrame() / fps;
  const byStage = time >= 7.8;
  const age = byStage ? time - 8.5 : time - 0.65;
  const step = Math.floor(age / (byStage ? 1.55 : 0.49));
  const theme = byStage ? blue : red;
  return (
    <Slide title="补丁怎么改计算顺序？" caption={
      !byStage ? '旧版算完一整帧，再开始下一帧。'
        : time < 13.35 ? '需要的旧值已经在延迟线里，就可以让同一级先算完一小批。'
          : '连续的独立运算可以用 SIMD，一条指令处理多帧。'
    }>
      <div style={{ ...point(4, 0, 1144, 42), color: theme, fontSize: 30, fontWeight: 700 }}>
        {byStage ? '新版 · 按阶段推进' : '旧版 · 按帧推进'}
        <span style={{ float: 'right', color: muted, fontWeight: 400 }}>示意 4 帧 · 实际每块最多 64 帧</span>
      </div>
      <div style={{
        ...point(0, 78, 1152, 310), display: 'grid',
        gridTemplateColumns: '160px repeat(3, 1fr)', gridTemplateRows: '50px repeat(4, 54px)',
        gap: 10, alignItems: 'center', textAlign: 'center', fontSize: 30,
      }}>
        <div />
        {stageLabels.map(label => <strong key={label} style={{ color: muted }}>{label}</strong>)}
        {demoFrames.map((name, row) => (
          <React.Fragment key={name}>
            <div style={{ color: muted, textAlign: 'left', paddingLeft: 8 }}>{name}</div>
            {stageLabels.map((label, col) => {
              const rank = byStage ? col : row * stageLabels.length + col;
              const active = rank === step;
              const complete = rank < step;
              return <div key={label} style={{
                height: 54, display: 'grid', placeItems: 'center', borderRadius: 9,
                background: active ? 'var(--dl-highlighter)' : complete ? `color-mix(in srgb, ${theme} 9%, ${surface})` : surface,
                border: `1px solid ${active ? theme : line}`,
                color: active ? ink : complete ? theme : muted, fontWeight: 650,
              }}>{active ? '计算中' : complete ? '完成' : '—'}</div>;
            })}
          </React.Fragment>
        ))}
      </div>
    </Slide>
  );
}

function Dattorro() {
  const scenes = [Echo, Tank, Schedule];
  return scenes.map((Scene, index) => (
    <Sequence key={Scene.name} from={chapters[index] * fps} durationInFrames={(chapters[index + 1] - chapters[index]) * fps}>
      <Scene />
    </Sequence>
  ));
}

function clock(frame) {
  const seconds = Math.floor(frame / fps);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function AnimationPlayer() {
  const playerRef = useRef(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const chapter = chapters.slice(0, chapterLabels.length).findLastIndex(start => start * fps <= frame);

  useEffect(() => {
    const player = playerRef.current;
    const readFrame = ({ detail }) => setFrame(detail.frame);
    const play = () => setPlaying(true);
    const pause = () => setPlaying(false);
    player.addEventListener('frameupdate', readFrame);
    player.addEventListener('play', play);
    player.addEventListener('pause', pause);
    player.addEventListener('ended', pause);
    return () => {
      player.removeEventListener('frameupdate', readFrame);
      player.removeEventListener('play', play);
      player.removeEventListener('pause', pause);
      player.removeEventListener('ended', pause);
    };
  }, []);

  function seek(nextFrame) {
    playerRef.current.seekTo(nextFrame);
    setFrame(nextFrame);
  }

  return (
    <>
      <Player ref={playerRef} component={Dattorro} compositionWidth={1280} compositionHeight={720}
        durationInFrames={totalFrames} fps={fps} clickToPlay={false} style={{ width: '100%' }} />
      <div className="playback">
        <button type="button" className="dl-btn" onClick={event => playerRef.current.toggle(event.nativeEvent)}>
          {playing ? '暂停' : '播放'}
        </button>
        <input type="range" aria-label="播放进度" min={0} max={totalFrames - 1} value={frame}
          onChange={event => seek(event.currentTarget.valueAsNumber)} />
        <span className="time">{clock(frame)} / {clock(totalFrames)}</span>
      </div>
      <nav className="chapters" aria-label="动画章节">
        {chapterLabels.map((label, index) => (
          <button key={label} type="button" className="dl-btn" onClick={() => seek(chapters[index] * fps)}
            aria-current={index === chapter ? 'true' : undefined}>
            {clock(chapters[index] * fps)} {label}
          </button>
        ))}
      </nav>
    </>
  );
}

createRoot(document.getElementById('dattorro-animation')).render(<AnimationPlayer />);
