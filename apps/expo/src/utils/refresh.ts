import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

export function useRefresh() {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      // Refetch all queries that are active in the current screen context
      await queryClient.refetchQueries({ type: "active" });
    } catch {
      // Query errors can contain device credentials; screens render retry states.
      console.error("Failed to refetch active queries");
    } finally {
      setRefreshing(false);
    }
  }, [queryClient]);

  return { refreshing, onRefresh };
}
