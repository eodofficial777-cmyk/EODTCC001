'use client';

import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import { updateUser } from '@/app/actions/update-user';
import { getGameMetadata } from '@/app/actions/get-game-metadata';
import { Skeleton } from '@/components/ui/skeleton';
import type { Title } from '@/lib/types';
import { ScrollArea } from '@/components/ui/scroll-area';

export function ChangeTitleDialog({
  user,
  userData,
  onTitleChanged,
  isOpen,
  onOpenChange,
}: {
  user: any;
  userData: any;
  onTitleChanged: () => void;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const [allTitles, setAllTitles] = useState<Title[]>([]);
  const [isMetadataLoading, setIsMetadataLoading] = useState(true);
  const [selectedTitle, setSelectedTitle] = useState<string>(
    userData.titles?.[0] || ''
  );
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    async function fetchMetadata() {
      if (!isOpen) return;
      setIsMetadataLoading(true);
      const { data, error } = await getGameMetadata();
      if (error) {
        toast({
          variant: 'destructive',
          title: '錯誤',
          description: `無法載入稱號資料: ${error}`,
        });
      } else {
        setAllTitles(data?.titles || []);
      }
      setIsMetadataLoading(false);
    }

    fetchMetadata();
  }, [isOpen, toast]);

  useEffect(() => {
    setSelectedTitle(userData.titles?.[0] || '');
  }, [userData.titles]);

  const handleSave = async () => {
    if (!selectedTitle || selectedTitle === userData.titles?.[0]) {
      onOpenChange(false);
      return;
    }

    setIsSaving(true);
    const otherTitles = userData.titles.filter((t: string) => t !== selectedTitle);
    const newTitlesArray = [selectedTitle, ...otherTitles];

    try {
      const result = await updateUser(user.uid, { titles: newTitlesArray }, false);
      if (result.error) throw new Error(result.error);
      toast({ title: '成功', description: '您的稱號已更新！' });
      onTitleChanged();
      onOpenChange(false);
    } catch (error: any) {
      toast({ variant: 'destructive', title: '更新失敗', description: error.message });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>更換顯示稱號</DialogTitle>
        </DialogHeader>
        <div className="py-4">
          {isMetadataLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <ScrollArea className="h-[50vh] pr-4">
              <TooltipProvider>
                <RadioGroup
                  value={selectedTitle}
                  onValueChange={setSelectedTitle}
                  className="space-y-2"
                >
                  {(userData.titles || []).map((titleId: string) => {
                    const titleData = allTitles?.find(
                      (t: any) => t.id === titleId
                    );
                    const titleName = titleData?.name || titleId;
                    const titleDescription =
                      titleData?.description || '沒有說明';
                    return (
                      <Tooltip key={titleId} delayDuration={100}>
                        <TooltipTrigger asChild>
                          <Label
                            htmlFor={titleId}
                            className="flex items-center justify-between rounded-md border p-3 hover:bg-accent has-[[data-state=checked]]:border-primary"
                          >
                            {titleName}
                            <RadioGroupItem value={titleId} id={titleId} />
                          </Label>
                        </TooltipTrigger>
                        <TooltipContent side="right">
                          <p>{titleDescription}</p>
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </RadioGroup>
              </TooltipProvider>
            </ScrollArea>
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">取消</Button>
          </DialogClose>
          <Button onClick={handleSave} disabled={isSaving || isMetadataLoading}>
            {isSaving ? '儲存中...' : '設為目前稱號'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
