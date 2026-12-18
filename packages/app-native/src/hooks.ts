// Small hooks the phone and TV screens both use.
import {useEffect, useState} from "react";

/** `value`, once it has stopped changing for `ms` (a search box's text, a filter's query). */
export function useDebounced<T>(value: T, ms = 350): T {
    const [out, setOut] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setOut(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return out;
}
