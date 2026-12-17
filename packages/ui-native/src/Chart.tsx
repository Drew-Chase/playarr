// A line chart of a few series over time, like the web's LineChart in
// components/activity/ServerStats.tsx: faint grid lines, the scale on the left,
// the first and last time underneath, and each series as a line over a soft
// fill. Touching it shows the values at that moment.
import {useState} from "react";
import {type GestureResponderEvent, Text, View} from "react-native";
import Svg, {Circle, Defs, Line, LinearGradient, Path, Stop, Text as SvgText} from "react-native-svg";
import {colors} from "@playarr/theme";

export interface ChartSeries {
    name: string;
    color: string;
    values: number[];
}

const PAD = {top: 8, right: 8, bottom: 22, left: 40};

export function LineChart({times, series, max: fixedMax, format = v => `${Math.round(v)}%`, tick = format, timeLabel, height = 168, label}: {
    times: number[];
    series: ChartSeries[];
    /** A fixed top, such as 100 for percentages; otherwise it fits the data. */
    max?: number;
    format?: (v: number) => string;
    /** The scale's labels, when they should be shorter than `format` (a number without its unit). */
    tick?: (v: number) => string;
    timeLabel: (t: number) => string;
    height?: number;
    /** What the chart shows, for screen readers. */
    label: string;
}) {
    const [width, setWidth] = useState(0);
    const [touch, setTouch] = useState<number | null>(null);
    const plotW = Math.max(width - PAD.left - PAD.right, 1);
    const plotH = height - PAD.top - PAD.bottom;
    const n = times.length;
    const x = (i: number) => PAD.left + (n <= 1 ? plotW : (i / (n - 1)) * plotW);
    const top = fixedMax ?? Math.max(1, ...series.flatMap(s => s.values)) * 1.15;
    const y = (v: number) => PAD.top + plotH - (Math.min(Math.max(v, 0), top) / top) * plotH;
    const ticks = [0, top / 2, top];
    const at = (e: GestureResponderEvent) => {
        if (n < 2) return;
        const rel = (e.nativeEvent.locationX - PAD.left) / plotW;
        setTouch(Math.round(Math.min(Math.max(rel, 0), 1) * (n - 1)));
    };
    const line = (values: number[]) => values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
    const area = (values: number[]) => `${line(values)} L${x(values.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;

    return (
        <View onLayout={e => setWidth(e.nativeEvent.layout.width)} accessible accessibilityRole="image" accessibilityLabel={label}
              onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true}
              onResponderGrant={at} onResponderMove={at} onResponderRelease={() => setTouch(null)} onResponderTerminate={() => setTouch(null)}>
            {width > 0 ? (
                <Svg width={width} height={height}>
                    <Defs>
                        {series.map((s, i) => (
                            <LinearGradient key={s.name} id={`fill${i}`} x1="0" y1="0" x2="0" y2="1">
                                <Stop offset="0" stopColor={s.color} stopOpacity={0.28}/>
                                <Stop offset="1" stopColor={s.color} stopOpacity={0}/>
                            </LinearGradient>
                        ))}
                    </Defs>
                    {ticks.map(v => (
                        <Line key={v} x1={PAD.left} x2={PAD.left + plotW} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.06)" strokeWidth={1}/>
                    ))}
                    {ticks.map(v => (
                        <SvgText key={`t${v}`} x={PAD.left - 6} y={y(v) + 4} textAnchor="end" fontSize={10} fill={colors.default[500]}>
                            {v === 0 ? "0" : tick(v)}
                        </SvgText>
                    ))}
                    {n > 1 ? (
                        <>
                            <SvgText x={PAD.left} y={height - 6} fontSize={10} fill={colors.default[500]}>{timeLabel(times[0])}</SvgText>
                            <SvgText x={PAD.left + plotW} y={height - 6} textAnchor="end" fontSize={10} fill={colors.default[500]}>now</SvgText>
                            {series.map((s, i) => <Path key={`a${s.name}`} d={area(s.values)} fill={`url(#fill${i})`}/>)}
                            {series.map(s => (
                                <Path key={s.name} d={line(s.values)} fill="none" stroke={s.color} strokeWidth={2}
                                      strokeLinejoin="round" strokeLinecap="round"/>
                            ))}
                        </>
                    ) : null}
                    {touch != null ? (
                        <>
                            <Line x1={x(touch)} x2={x(touch)} y1={PAD.top} y2={PAD.top + plotH} stroke="rgba(255,255,255,0.3)" strokeWidth={1}/>
                            {series.map(s => (
                                <Circle key={s.name} cx={x(touch)} cy={y(s.values[touch] ?? 0)} r={4} fill={s.color}
                                        stroke={colors.content1} strokeWidth={2}/>
                            ))}
                        </>
                    ) : null}
                </Svg>
            ) : <View style={{height}}/>}
            {touch != null ? (
                <View pointerEvents="none" className="absolute top-0 rounded-medium bg-content2 px-2.5 py-1.5 border border-divider"
                      style={{left: Math.min(Math.max(x(touch) - 70, 0), Math.max(width - 140, 0)), width: 140}}>
                    <Text className="text-default-500 text-[11px]">{timeLabel(times[touch])}</Text>
                    {series.map(s => (
                        <View key={s.name} className="flex-row items-center gap-1.5">
                            <View className="w-2.5 h-0.5 rounded-full" style={{backgroundColor: s.color}}/>
                            <Text className="text-foreground text-xs font-semibold">{format(s.values[touch] ?? 0)}</Text>
                            <Text className="text-default-500 text-xs flex-1" numberOfLines={1}>{s.name}</Text>
                        </View>
                    ))}
                </View>
            ) : null}
        </View>
    );
}

/** The latest value of each series, large, with its colour key: the readout above a chart. */
export function Readout({series, format = v => `${Math.round(v)}%`}: { series: ChartSeries[]; format?: (v: number) => string }) {
    return (
        <View className="flex-row gap-6">
            {series.map(s => (
                <View key={s.name} className="gap-0.5">
                    <Text className="text-foreground text-2xl font-semibold">{format(s.values[s.values.length - 1] ?? 0)}</Text>
                    <View className="flex-row items-center gap-1.5">
                        <View className="w-3 h-0.5 rounded-full" style={{backgroundColor: s.color}}/>
                        <Text className="text-default-500 text-xs">{s.name}</Text>
                    </View>
                </View>
            ))}
        </View>
    );
}
