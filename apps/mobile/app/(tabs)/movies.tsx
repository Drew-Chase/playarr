// Every movie library, with a switch when there is more than one.
import {useLibraries} from "@playarr/core";
import {LibraryView} from "../../src/LibraryView";

export default function Movies() {
    const {data, isLoading} = useLibraries();
    return <LibraryView title="Movies" libraries={(data ?? []).filter(l => l.type === "movie")} loading={isLoading}
                        emptyText="This server has no movie library you can see."/>;
}
