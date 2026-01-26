'use client';

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AdminNotification } from '@/lib/types';
import { Bell } from "lucide-react";

export default function AdminNotifications({ notifications, onMarkRead }: { notifications: AdminNotification[], onMarkRead: (id: string) => void }) {
  if (notifications.length === 0) {
    return (
      <div className="text-center text-muted-foreground py-16">
        <Bell className="mx-auto h-12 w-12" />
        <h3 className="mt-4 text-lg font-semibold">沒有新的通知</h3>
        <p className="mt-1 text-sm">目前系統中沒有需要處理的通知。</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {notifications.map((notif) => (
        <Alert key={notif.id} className={cn(notif.read && "opacity-60")}>
          <Bell className="h-4 w-4" />
          <AlertTitle>
            {notif.type === 'special_item_used' ? '特殊道具使用紀錄' : '系統通知'}
          </AlertTitle>
          <AlertDescription className="flex justify-between items-center">
            <div>
              <p>玩家 <strong>{notif.userName}</strong> 使用了特殊道具「{notif.itemName}」。</p>
              <p className="text-xs text-muted-foreground mt-1">
                {notif.timestamp?.toDate ? new Date(notif.timestamp.toDate()).toLocaleString() : ''}
              </p>
            </div>
            {!notif.read && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onMarkRead(notif.id)}
              >
                標示為已讀
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ))}
    </div>
  );
}
