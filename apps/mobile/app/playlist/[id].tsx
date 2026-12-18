import {FlatList, Image, Pressable, Text, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {usePlaylistItems} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {Header} from "../../src/Header";
import {art, formatDuration, progressOf} from "@playarr/app-native";
import {Empty} from "../../src/Page";

/** A playlist's items in order; Play starts the first. */
export default function Playlist() {
    const {id, title} = useLocalSearchParams<{ id: string; title?: string }>();
    const router = useRouter();
    const {data, isLoading, error} = usePlaylistItems(id);
    const first = data?.[0];
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title={title ?? "Playlist"}
                    right={first ? <Button size="sm" color="primary" icon="mdi:play"
                                           onPress={() => router.push({pathname: "/player/[id]", params: {id: first.ratingKey}})}>Play</Button> : undefined}/>
            {error ? <Empty title="Can't load this playlist" text={(error as Error).message}/> : (
                <FlatList data={data ?? []} keyExtractor={(i, n) => `${i.ratingKey}-${n}`} contentContainerClassName="pb-10"
                          ListEmptyComponent={isLoading ? undefined : <Empty title="This playlist is empty"/>}
                          renderItem={({item, index}) => {
                              const progress = progressOf(item);
                              return (
                                  <Pressable className="flex-row items-center gap-3 px-4 py-2 active:bg-content1" accessibilityRole="button"
                                             onPress={() => router.push({pathname: "/item/[id]", params: {id: item.ratingKey}})}>
                                      <Text className="text-default-500 text-xs w-6 text-right">{index + 1}</Text>
                                      <View className="w-28 rounded-medium overflow-hidden bg-content2" style={{aspectRatio: 16 / 9}}>
                                          {item.thumb || item.art ? <Image source={art(item.type === "movie" ? item.art || item.thumb : item.thumb, 240, 135)} className="w-full h-full"/> : null}
                                          {progress ? (
                                              <View className="absolute left-1 right-1 bottom-1 h-1 rounded-full bg-black/60 overflow-hidden">
                                                  <View className="h-full bg-primary" style={{width: `${progress * 100}%`}}/>
                                              </View>
                                          ) : null}
                                      </View>
                                      <View className="flex-1">
                                          {item.type === "episode" ? <Text className="text-default-500 text-xs" numberOfLines={1}>{item.grandparentTitle} · S{item.parentIndex} E{item.index}</Text> : null}
                                          <Text className="text-foreground text-sm" numberOfLines={2}>{item.title}</Text>
                                          <Text className="text-default-500 text-xs">{formatDuration(item.duration)}</Text>
                                      </View>
                                  </Pressable>
                              );
                          }}/>
            )}
        </SafeAreaView>
    );
}
