// A QR code drawn with react-native-svg, from the same generator the web uses
// (qrcode-generator), so a TV can show a link or code for a phone's camera.
// Dark modules on white with the four-module quiet zone scanners need: an
// inverted (light on dark) code doesn't scan everywhere, so the white tile
// sits on the app's dark card instead.
import {useMemo} from "react";
import {View} from "react-native";
import Svg, {Rect} from "react-native-svg";
import qrcode from "qrcode-generator";
import {radius} from "@playarr/theme";

/** The blank border around the code, in modules, as the QR standard asks. */
const QUIET = 4;

/** How far, in modules, each row's rects reach into the rows above and below. */
const OVERLAP = 0.04;

/** Each row's runs of dark modules, one rect per run instead of one per module. */
function runs(value: string): { count: number; rects: { x: number; y: number; w: number }[] } {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    const rects: { x: number; y: number; w: number }[] = [];
    for (let r = 0; r < count; r++) {
        let start = -1;
        for (let c = 0; c <= count; c++) {
            const dark = c < count && qr.isDark(r, c);
            if (dark && start < 0) start = c;
            if (!dark && start >= 0) {
                rects.push({x: start + QUIET, y: r + QUIET, w: c - start});
                start = -1;
            }
        }
    }
    return {count, rects};
}

export function QrCode({value, size = 240, accessibilityLabel}: {
    /** The text to encode, such as a pairing link. */
    value: string;
    /** Width and height in dp, quiet zone included. */
    size?: number;
    accessibilityLabel?: string;
}) {
    const {count, rects} = useMemo(() => runs(value), [value]);
    const span = count + QUIET * 2;
    return (
        <View style={{width: size, height: size, borderRadius: radius.medium, overflow: "hidden", backgroundColor: "#fff"}}
              accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel ?? "QR code"}>
            <Svg width={size} height={size} viewBox={`0 0 ${span} ${span}`}>
                {/* Rows overlap by a sliver: at sizes that aren't a whole number of pixels per
                    module, rows of exactly 1 leave hairline gaps that some scanners can't read past. */}
                {rects.map(q => <Rect key={`${q.x}.${q.y}`} x={q.x} y={q.y - OVERLAP} width={q.w} height={1 + OVERLAP * 2} fill="#000"/>)}
            </Svg>
        </View>
    );
}
