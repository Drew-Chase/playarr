// A collection: its titles as posters, with Play and Shuffle like the web's
// collection page. Each title opens its own page; a long press opens its menu.
import {FlatList, Text, useWindowDimensions, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useCollectionItems, useMetadata} from "@playarr/core";
import {Button, PosterCard} from "@playarr/ui-native";
import {Header} from "../../src/Header";
import {useItemMenu} from "../../src/item/ItemMenuProvider";
import {itemHref, posterOf, progressOf, subtitleOf} from "@playarr/app-native";
import {Empty} from "../../src/Page";

export default function Collection() {
    const {id, title} = useLocalSearchParams<{ id: string; title?: string }>();
    const router = useRouter();
    const menu = useItemMenu();
    const {width} = useWindowDimensions();
    const columns = Math.max(3, Math.floor((width - 16) / 150));
    const cardWidth = Math.floor((width - 16 - (columns - 1) * 8) / columns);
    const {data: collection} = useMetadata(id);
    const {data: items, isLoading, error} = useCollectionItems(id);
    // Only movies and episodes play, as on the web; a collection of shows opens each show
    const playable = (items ?? []).filter(i => i.type === "movie" || i.type === "episode");
    const next = playable.find(i => !i.viewCount) ?? playable[0];
    const shuffle = () => {
        if (!playable.length) return;
        const pick = playable[Math.floor(Math.random() * playable.length)];
        router.push({pathname: "/player/[id]", params: {id: pick.ratingKey}});
    };
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title={collection?.title ?? title ?? "Collection"}
                    right={collection ? <Button variant="light" pill icon="mdi:dots-vertical" accessibilityLabel="More" onPress={() => menu(collection)}/> : undefined}/>
            {error ? <Empty title="Can't load this collection" text={(error as Error).message}/> : (
                <FlatList data={items ?? []} key={columns} numColumns={columns} keyExtractor={i => i.ratingKey}
                          columnWrapperClassName="gap-2" contentContainerClassName="gap-3 px-2 pb-10"
                          ListHeaderComponent={
                              <View className="gap-3 px-2 pb-2">
                                  {collection?.summary ? <Text className="text-default-500 text-sm" numberOfLines={4}>{collection.summary}</Text> : null}
                                  {next ? (
                                      <View className="flex-row gap-2">
                                          <View className="flex-1">
                                              <Button color="primary" icon="mdi:play"
                                                      onPress={() => router.push({pathname: "/player/[id]", params: {id: next.ratingKey}})}>Play</Button>
                                          </View>
                                          <Button variant="flat" icon="mdi:shuffle-variant" onPress={shuffle}>Shuffle</Button>
                                      </View>
                                  ) : null}
                                  {items ? <Text className="text-default-500 text-xs">{items.length} titles</Text> : null}
                              </View>
                          }
                          ListEmptyComponent={isLoading ? undefined : <Empty title="This collection is empty"/>}
                          renderItem={({item}) => (
                              <PosterCard width={cardWidth} title={item.title} subtitle={subtitleOf(item)} image={posterOf(item)}
                                          progress={progressOf(item)} watched={!!item.viewCount && !item.viewOffset}
                                          onPress={() => router.push(itemHref(item))} onLongPress={() => menu(item)}/>
                          )}/>
            )}
        </SafeAreaView>
    );
}
