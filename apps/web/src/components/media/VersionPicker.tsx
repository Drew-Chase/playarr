import {Button, Dropdown, DropdownItem, DropdownMenu, DropdownTrigger} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useSearchParams} from "react-router-dom";
import type {PlexMediaItem} from "../../lib/types.ts";
import {findVersion, versionDetail, versionName} from "../../lib/versions.ts";

/**
 * Chooses which file of a title the page's Play buttons start. The choice is
 * the page's `v` parameter, so everything on the page agrees on it.
 */
export default function VersionPicker({item}: { item: PlexMediaItem }) {
    const [params, setParams] = useSearchParams();
    if ((item.Media?.length ?? 0) < 2) return null;
    const chosen = findVersion(item, Number(params.get("v")))!;

    return (
        <Dropdown placement="bottom-start">
            <DropdownTrigger>
                <Button variant="ghost" radius="sm" size="lg" className="border-2 border-white/90" aria-label={`Version: ${versionName(chosen)}`}
                        startContent={<Icon icon="mdi:filmstrip-box-multiple" width="20"/>}
                        endContent={<Icon icon="mdi:chevron-down" width="18"/>}>
                    {versionName(chosen)}
                </Button>
            </DropdownTrigger>
            <DropdownMenu aria-label="Version to play" selectionMode="single" disallowEmptySelection selectedKeys={[String(chosen.id)]}
                          onAction={key => setParams(p => {
                              p.set("v", String(key));
                              return p;
                          }, {replace: true})}>
                {item.Media!.map(m => (
                    <DropdownItem key={String(m.id)} description={versionDetail(m)} textValue={versionName(m)}>{versionName(m)}</DropdownItem>
                ))}
            </DropdownMenu>
        </Dropdown>
    );
}
