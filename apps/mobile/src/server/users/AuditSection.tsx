// Audit log: what people did with their permissions, newest first.
import {ActivityIndicator, FlatList, RefreshControl, Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {useAuditLog} from "@playarr/app-native";
import {Retry} from "./kit";

export function AuditSection() {
    const log = useAuditLog();
    if (log.isLoading) return <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;
    if (log.isError && !log.data) return <Retry title="Couldn't load the audit log" onRetry={() => void log.refetch()}/>;
    const records = log.data?.pages.flatMap(p => p.records) ?? [];
    if (!records.length) {
        return <Empty icon={<Icon icon="mdi:clipboard-text-clock-outline" size={40} color={colors.default[400]}/>}
                      title="Nothing yet" text="Changes people make with their permissions show up here."/>;
    }
    return (
        <FlatList data={records} keyExtractor={e => String(e.id)} contentContainerClassName="pb-12"
                  onEndReachedThreshold={0.5} onEndReached={() => log.hasNextPage && !log.isFetchingNextPage && void log.fetchNextPage()}
                  refreshControl={<RefreshControl refreshing={log.isRefetching && !log.isFetchingNextPage} onRefresh={() => void log.refetch()}
                                                  tintColor={colors.primary.DEFAULT} colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/>}
                  ListFooterComponent={log.isFetchingNextPage ? <ActivityIndicator className="py-4" color={colors.primary.DEFAULT}/> : undefined}
                  renderItem={({item: e}) => (
                      <View className="px-4 py-3 gap-0.5 border-b border-divider">
                          <View className="flex-row items-baseline justify-between gap-3">
                              <Text className="text-foreground text-sm font-medium flex-1" numberOfLines={1}>{e.userTitle}</Text>
                              <Text className="text-default-500 text-xs">
                                  {new Date(e.at).toLocaleString(undefined, {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"})}
                              </Text>
                          </View>
                          <Text className="text-foreground text-sm">
                              {e.action}
                              {e.target ? <Text className="text-default-500"> · {e.target}</Text> : null}
                              {e.detail && !e.detail.includes(".") ? <Text className="text-default-500"> ({e.detail})</Text> : null}
                          </Text>
                      </View>
                  )}/>
    );
}
