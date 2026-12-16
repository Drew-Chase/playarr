import {useState} from "react";
import {Avatar, Button, Checkbox, Input, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {api} from "../../lib/api.ts";
import type {PlexServerUser} from "../../lib/types.ts";

interface UserPickerProps {
    selectedIds: number[];
    onSelectionChange: (ids: number[]) => void;
}

export default function UserPicker({selectedIds, onSelectionChange}: UserPickerProps) {
    const [filter, setFilter] = useState("");
    const {data: users, isLoading, isError, refetch} = useQuery({
        queryKey: ["plexUsers"],
        queryFn: () => api.get<PlexServerUser[]>("/plex/users"),
    });

    if (isLoading) {
        return <div className="flex justify-center py-4"><Spinner size="sm"/></div>;
    }

    if (isError) {
        return (
            <div className="flex flex-col items-center gap-2 py-3 text-center">
                <p className="text-sm text-danger">Couldn't load users.</p>
                <Button size="sm" variant="flat" onPress={() => refetch()}
                        startContent={<Icon icon="mdi:refresh" width="16"/>}>
                    Try again
                </Button>
            </div>
        );
    }

    if (!users?.length) {
        return (
            <p className="text-sm text-foreground/50 text-center py-3">
                No one else uses this server yet. People show up here once they have access to the Plex server
                and the user list has synced.
            </p>
        );
    }

    const filtered = users.filter(u =>
        u.username.toLowerCase().includes(filter.toLowerCase()) ||
        u.title.toLowerCase().includes(filter.toLowerCase())
    );

    const toggle = (id: number) => {
        if (selectedIds.includes(id)) {
            onSelectionChange(selectedIds.filter(i => i !== id));
        } else {
            onSelectionChange([...selectedIds, id]);
        }
    };

    return (
        <div className="space-y-2">
            <Input
                size="sm"
                placeholder="Filter users..."
                value={filter}
                onValueChange={setFilter}
                startContent={<Icon icon="mdi:magnify" width="16"/>}
                isClearable
                onClear={() => setFilter("")}
            />
            <div className="max-h-48 overflow-y-auto space-y-1">
                {filtered.length === 0 && (
                    <p className="text-sm text-foreground/50 text-center py-2">No one matches “{filter}”</p>
                )}
                {filtered.map(user => (
                    <div
                        key={user.id}
                        className="flex items-center gap-3 p-2 rounded-lg hover:bg-content2 cursor-pointer"
                        onClick={() => toggle(user.id)}
                    >
                        <Checkbox
                            isSelected={selectedIds.includes(user.id)}
                            onValueChange={() => toggle(user.id)}
                            size="sm"
                        />
                        <Avatar src={user.thumb} name={user.username} size="sm"/>
                        <span className="text-sm">{user.title || user.username}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}
