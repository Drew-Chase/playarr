import {Icon} from "@iconify-icon/react";
import type {PostStep} from "../../lib/usenet.ts";

/** What happened to a job after its download, step by step. */
export default function PostLog({steps}: { steps: PostStep[] }) {
    return (
        <ol className="flex flex-col gap-1.5">
            {steps.map((s, i) => (
                <li key={i} className="flex gap-2 text-sm">
                    <Icon icon={s.ok ? "mdi:check-circle-outline" : "mdi:close-circle-outline"} width="18"
                          className={`shrink-0 ${s.ok ? "text-success" : "text-danger"}`}/>
                    <span className="font-medium capitalize shrink-0">{s.stage}</span>
                    <div className="text-default-500 min-w-0 flex-1">
                        <p className="break-words">{s.message}</p>
                        {s.output && (
                            <details className="mt-1">
                                <summary className="text-xs cursor-pointer hover:text-foreground w-fit">Output</summary>
                                <pre className="mt-1.5 p-2.5 rounded-lg bg-black/40 text-xs whitespace-pre-wrap break-words max-h-56 overflow-y-auto">{s.output}</pre>
                            </details>
                        )}
                    </div>
                </li>
            ))}
        </ol>
    );
}
