import {forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode} from "react";

const GAP = 24;
/** Cards stop growing at this width (`.grid-posters > *`). */
const MAX_CARD = 260;
/** What the sticky navbar and toolbar cover. */
const COVERED = 140;
/** How far past the screen cards are drawn. */
const OVERSCAN = 900;

export interface PagedGridHandle {
    scrollToIndex: (index: number) => void;
}

/**
 * A poster grid that only draws the rows near the screen, so a library of any
 * size stays quick. `textHeight` is the room under each poster. With `listRow`
 * it is a list instead, of rows that high.
 */
const PagedGrid = forwardRef<PagedGridHandle, {
    total: number;
    textHeight: number;
    /** Height over width of a card's picture. */
    aspect?: number;
    listRow?: number;
    renderItem: (index: number) => ReactNode;
    /** The indexes drawn, and the last one of the first row below the toolbar. */
    onRange: (first: number, last: number, top: number) => void;
}>(function PagedGrid({total, textHeight, aspect = 1.5, listRow, renderItem, onRange}, ref) {
    const box = useRef<HTMLDivElement>(null);
    const grid = useRef<HTMLDivElement>(null);
    const [{cols, rowHeight}, setLayout] = useState({cols: 0, rowHeight: 0});
    const [rows, setRows] = useState({first: 0, last: 0});

    useLayoutEffect(() => {
        const measure = () => {
            if (!grid.current) return;
            if (listRow) {
                setLayout(old => old.cols === 1 && old.rowHeight === listRow ? old : {cols: 1, rowHeight: listRow});
                return;
            }
            const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ");
            const width = Math.min(parseFloat(columns[0]) || 0, MAX_CARD);
            if (!width) return;
            const next = {cols: columns.length, rowHeight: Math.ceil(width * aspect + textHeight + GAP)};
            setLayout(old => old.cols === next.cols && old.rowHeight === next.rowHeight ? old : next);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(box.current!);
        return () => ro.disconnect();
    }, [textHeight, aspect, listRow]);

    const rowCount = cols ? Math.ceil(total / cols) : 0;

    const report = useRef(onRange);
    report.current = onRange;
    useLayoutEffect(() => {
        if (!cols || !total) return;
        let frame = 0;
        const update = () => {
            frame = 0;
            if (!box.current) return;
            const top = -box.current.getBoundingClientRect().top;
            const clamp = (r: number) => Math.max(0, Math.min(rowCount - 1, r));
            const first = clamp(Math.floor((top - OVERSCAN) / rowHeight));
            const last = clamp(Math.floor((top + window.innerHeight + OVERSCAN) / rowHeight));
            setRows(old => old.first === first && old.last === last ? old : {first, last});
            const visible = clamp(Math.floor((top + COVERED + rowHeight / 3) / rowHeight));
            report.current(first * cols, Math.min(total, (last + 1) * cols) - 1, Math.min(total, (visible + 1) * cols) - 1);
        };
        const onScroll = () => {
            frame ||= requestAnimationFrame(update);
        };
        update();
        window.addEventListener("scroll", onScroll, {passive: true});
        window.addEventListener("resize", onScroll);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener("scroll", onScroll);
            window.removeEventListener("resize", onScroll);
        };
    }, [cols, rowHeight, rowCount, total]);

    useImperativeHandle(ref, () => ({
        scrollToIndex: (index) => {
            if (!box.current || !cols) return;
            const y = box.current.getBoundingClientRect().top + window.scrollY + Math.floor(index / cols) * rowHeight - COVERED;
            // Gliding past thousands of posters would load them all on the way
            const far = Math.abs(y - window.scrollY) > window.innerHeight * 3;
            window.scrollTo({top: y, behavior: far ? "auto" : "smooth"});
        },
    }), [cols, rowHeight]);

    // A shorter list can leave the page scrolled past its end
    const first = Math.min(rows.first, Math.max(0, rowCount - 1));
    const indexes: number[] = [];
    if (cols) for (let i = first * cols; i < Math.min(total, (rows.last + 1) * cols); i++) indexes.push(i);

    useEffect(() => {
        if (rows.last >= rowCount && rowCount) setRows(r => ({first: Math.min(r.first, rowCount - 1), last: rowCount - 1}));
    }, [rows.last, rowCount]);

    return (
        <div ref={box} className="relative" style={{height: rowCount * rowHeight}}>
            <div ref={grid} className={listRow ? "absolute inset-x-0" : "grid-posters absolute inset-x-0"}
                 style={{top: first * rowHeight, gridAutoRows: rowHeight && !listRow ? rowHeight - GAP : undefined}}>
                {indexes.map(renderItem)}
            </div>
        </div>
    );
});

export default PagedGrid;
