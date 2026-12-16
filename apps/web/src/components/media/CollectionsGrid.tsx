import {useNavigate} from "react-router-dom";
import {Icon} from "@iconify-icon/react";
import {useLibraryCollections} from "../../hooks/usePlex.ts";
import {plexImage} from "../../lib/utils.ts";

/** A library's collections as a poster grid; each opens its collection page. */
export default function CollectionsGrid({sectionId}: { sectionId: string }) {
    const navigate = useNavigate();
    const {data: collections, isLoading} = useLibraryCollections(sectionId);

    if (isLoading) {
        return (
            <div className="grid-posters">
                {Array.from({length: 12}).map((_, i) => (
                    <div key={i}>
                        <div className="aspect-[2/3] rounded-xl bg-content2 animate-pulse"/>
                        <div className="mt-2 h-3 w-3/4 rounded-full bg-content2 animate-pulse"/>
                    </div>
                ))}
            </div>
        );
    }
    if (!collections?.length) {
        return (
            <div className="flex flex-col items-center text-center py-20 gap-2">
                <div className="w-16 h-16 rounded-2xl bg-content2 flex items-center justify-center">
                    <Icon icon="mdi:folder-multiple-image" width="32" className="text-default-400"/>
                </div>
                <p className="font-semibold">No collections yet</p>
                <p className="text-sm text-default-500 max-w-sm">
                    Group titles from their ⋮ menu under Collections…, or make a smart collection that fills itself from rules.
                </p>
            </div>
        );
    }
    return (
        <div className="grid-posters">
            {collections.map(c => {
                const img = plexImage(c.thumb, 300, 450);
                const smart = c.smart === true || c.smart === "1";
                return (
                    <button key={c.ratingKey} type="button" onClick={() => navigate(`/collection/${c.ratingKey}`)}
                            className="group text-left pb-8 transition-transform duration-200 hover:scale-105 focus-visible:outline-none">
                        <span className="relative block aspect-[2/3] rounded-xl overflow-hidden bg-content2 shadow-card ring-1 ring-white/5 group-focus-visible:ring-2 group-focus-visible:ring-primary">
                            {img ? <img src={img} alt="" loading="lazy" className="w-full h-full object-cover"/> : (
                                <span className="flex items-center justify-center w-full h-full text-default-400">
                                    <Icon icon="mdi:folder-multiple-image" width="56"/>
                                </span>
                            )}
                            {smart && (
                                <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                    <Icon icon="mdi:auto-fix" width="12"/> Smart
                                </span>
                            )}
                            <span className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>
                        </span>
                        <span className="block mt-2 px-1">
                            <span className="block text-sm font-semibold truncate">{c.title}</span>
                            <span className="block text-xs text-default-400 truncate">
                                {c.childCount ?? 0} {c.childCount === 1 ? "item" : "items"}
                            </span>
                        </span>
                    </button>
                );
            })}
        </div>
    );
}
