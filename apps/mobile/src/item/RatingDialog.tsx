// Your own rating of a Plex title, as on the TV and the web's StarRating: a
// dialog of five stars, tapped in halves (the left half of a star gives half
// of it), saved to Plex with Save. Clear rating removes it.
import {useState} from "react";
import {Text, View} from "react-native";
import {starsText} from "@playarr/app-native";
import {Dialog, StarRow} from "@playarr/ui-native";

export function RatingDialog({stars, onRate, onClose}: { stars: number; onRate: (value: number | null) => void; onClose: () => void }) {
    const [value, setValue] = useState(stars);
    const done = (next: number | null) => {
        onClose();
        onRate(next);
    };
    return (
        <Dialog isOpen title="Your rating" message="Your own rating, kept in Plex. Tap the left half of a star for half of it." onClose={onClose}
                actions={[
                    ...(stars ? [{label: "Clear", onPress: () => done(null)}] : []),
                    {label: "Cancel", onPress: onClose},
                    {label: "Save", primary: true, onPress: () => done(value || null)},
                ]}>
            <View className="items-center gap-3 py-3">
                <StarRow value={value} onChange={setValue} size={48} gap={10} label={`Your rating: ${starsText(value)}`}/>
                <Text className="text-foreground text-lg font-semibold">{starsText(value)}</Text>
            </View>
        </Dialog>
    );
}
