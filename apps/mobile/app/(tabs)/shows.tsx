// Every TV library, with a switch when there is more than one.
import {useLibraries} from "@playarr/core";
import {LibraryView} from "../../src/LibraryView";

export default function Shows() {
    const {data, isLoading} = useLibraries();
    return <LibraryView title="TV Shows" libraries={(data ?? []).filter(l => l.type === "show")} loading={isLoading}
                        emptyText="This server has no TV library you can see."/>;
}
