// A person's photos: a row of them on their page (as the phone's), and OK
// opens one full screen, with Previous and Next under it (wrapping round)
// and Back to close it.
import {Image, Modal, Text, useWindowDimensions, View} from "react-native";
import type {TmdbImage} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Focusable, FocusLayer} from "@playarr/ui-native";
import {tmdbArt} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {ShelfSection} from "../Pane";

const HEIGHT = 200;
const keyOf = (img: TmdbImage) => img.file_path;

export function PhotoRow({images, onPress}: { images: TmdbImage[]; onPress: (index: number) => void }) {
    return (
        <ShelfSection title="Photos" items={images} keyOf={keyOf} renderItem={img => {
            const ratio = img.aspect_ratio || 2 / 3;
            return (
                <Focusable rounded={radius.medium} onPress={() => onPress(images.indexOf(img))} accessibilityRole="imagebutton"
                           accessibilityLabel="Photo" style={{width: Math.round(HEIGHT * ratio) + 6}}>
                    <View className="bg-content2 overflow-hidden" style={{height: HEIGHT, aspectRatio: ratio, borderRadius: radius.medium}}>
                        <Image source={{uri: tmdbArt(img.file_path, "w342")}} style={{width: "100%", height: "100%"}}/>
                    </View>
                </Focusable>
            );
        }}/>
    );
}

export function PhotoViewer({images, index, onIndex, onClose}: {
    images: TmdbImage[];
    /** The photo shown, or null when closed. */
    index: number | null;
    onIndex: (index: number) => void;
    onClose: () => void;
}) {
    const {height} = useWindowDimensions();
    const img = index === null ? undefined : images[index];
    const ratio = img?.aspect_ratio || 2 / 3;
    const many = images.length > 1;
    const step = (by: number) => index !== null && onIndex((index + by + images.length) % images.length);
    const photoHeight = height - tv.safe.vertical * 2 - 72;
    return (
        <Modal visible={index !== null} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 items-center justify-center gap-4" style={{backgroundColor: "rgba(0,0,0,0.92)", paddingVertical: tv.safe.vertical}}>
                    {img ? (
                        <Image source={{uri: tmdbArt(img.file_path, "w1280")}} resizeMode="contain"
                               style={{height: photoHeight, aspectRatio: ratio, borderRadius: radius.medium, backgroundColor: colors.content1}}/>
                    ) : null}
                    {/* Wrapping round rather than disabling at the ends, so the focused button never goes away */}
                    <View className="flex-row items-center gap-4">
                        {many ? <Button variant="flat" icon="mdi:chevron-left" accessibilityLabel="Previous photo" onPress={() => step(-1)}/> : null}
                        <Text className="text-default-500" style={textStyle("meta")}>{index === null ? "" : `${index + 1} of ${images.length}`}</Text>
                        {many ? <Button variant="flat" icon="mdi:chevron-right" accessibilityLabel="Next photo" hasTVPreferredFocus onPress={() => step(1)}/> : null}
                        <Button variant="light" icon="mdi:close" hasTVPreferredFocus={!many} onPress={onClose}>Close</Button>
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}
