// Your playlists, and one playlist's items in order.
import {FlatList, Image, Pressable, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {usePlaylists} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";
import {Header} from "../src/Header";
import {art, formatDuration} from "../src/media";
import {Empty} from "../src/Page";

export default function Playlists() {
    const router = useRouter();
    const {data, isLoading, error} = usePlaylists();
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title="Playlists"/>
            {error ? <Empty title="Can't load playlists" text={(error as Error).message}/> : (
                <FlatList data={data ?? []} keyExtractor={p => p.ratingKey} contentContainerClassName="pb-10"
                          ListEmptyComponent={isLoading ? undefined : <Empty title="No playlists" text="Make playlists in Playarr on the web."/>}
                          renderItem={({item: p}) => (
                              <Pressable className="flex-row items-center gap-3 px-4 py-2 active:bg-content1" accessibilityRole="button"
                                         onPress={() => router.push({pathname: "/playlist/[id]", params: {id: p.ratingKey, title: p.title}})}>
                                  <View className="w-16 h-16 rounded-medium overflow-hidden bg-content2 items-center justify-center">
                                      {p.composite || p.thumb ? <Image source={art(p.composite || p.thumb, 160, 160)} className="w-full h-full"/>
                                          : <Icon icon="mdi:playlist-play" size={28} color={colors.default[400]}/>}
                                  </View>
                                  <View className="flex-1">
                                      <Text className="text-foreground text-base" numberOfLines={1}>{p.title}</Text>
                                      <Text className="text-default-500 text-xs">
                                          {p.leafCount} item{p.leafCount === 1 ? "" : "s"}{p.duration ? ` · ${formatDuration(p.duration)}` : ""}
                                      </Text>
                                  </View>
                                  <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
                              </Pressable>
                          )}/>
            )}
        </SafeAreaView>
    );
}
