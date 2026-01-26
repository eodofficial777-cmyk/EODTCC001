'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { useToast } from '@/hooks/use-toast';
import { useStorage } from '@/firebase';
import { updateUser } from '@/app/actions/update-user';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';

const urlSchema = z.string().url('請輸入有效的網址');
const fileSchema = z.custom<File>((val) => val instanceof File, '請選擇一個檔案').optional();

const profileSchema = z
  .object({
    avatarType: z.enum(['url', 'upload']),
    avatarUrl: z.string().optional(),
    avatarFile: fileSchema,
    characterSheetType: z.enum(['url', 'upload']),
    characterSheetUrl: z.string().optional(),
    characterSheetFile: fileSchema,
  })
  .superRefine((data, ctx) => {
    if (data.avatarType === 'url') {
      if (!urlSchema.safeParse(data.avatarUrl).success) {
        ctx.addIssue({
          code: 'custom',
          message: '請輸入有效的大頭貼網址',
          path: ['avatarUrl'],
        });
      } else if (data.avatarUrl && !data.avatarUrl.startsWith('https://images.plurk.com/')) {
        ctx.addIssue({
          code: 'custom',
          message: '網址必須以 https://images.plurk.com/ 開頭',
          path: ['avatarUrl'],
        });
      }
    }
    if (data.characterSheetType === 'url') {
      if (!urlSchema.safeParse(data.characterSheetUrl).success) {
        ctx.addIssue({
          code: 'custom',
          message: '請輸入有效的角色卡網址',
          path: ['characterSheetUrl'],
        });
      } else if (data.characterSheetUrl && !data.characterSheetUrl.startsWith('https://images.plurk.com/')) {
        ctx.addIssue({
          code: 'custom',
          message: '網址必須以 https://images.plurk.com/ 開頭',
          path: ['characterSheetUrl'],
        });
      }
    }
  });


export function EditProfileDialog({
  user,
  userData,
  onProfileChanged,
  isOpen,
  onOpenChange,
}: {
  user: any;
  userData: any;
  onProfileChanged: () => void;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const storage = useStorage();

  const form = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      avatarType: 'url',
      avatarUrl: userData?.avatarUrl || '',
      characterSheetType: 'url',
      characterSheetUrl: userData?.characterSheetUrl || '',
    },
  });

  const uploadFile = async (file: File, path: string): Promise<string> => {
    if (!storage) throw new Error('Storage service not available.');
    const fileRef = ref(storage, path);
    await uploadBytes(fileRef, file);
    return await getDownloadURL(fileRef);
  };

  const onSubmit = async (values: z.infer<typeof profileSchema>) => {
    try {
      let finalAvatarUrl = userData.avatarUrl;
      if (values.avatarType === 'upload' && values.avatarFile) {
        finalAvatarUrl = await uploadFile(values.avatarFile, `users/${user.uid}/avatar`);
      } else if (values.avatarType === 'url') {
        finalAvatarUrl = values.avatarUrl;
      }

      let finalSheetUrl = userData.characterSheetUrl;
      if (values.characterSheetType === 'upload' && values.characterSheetFile) {
        finalSheetUrl = await uploadFile(values.characterSheetFile, `users/${user.uid}/character_sheet`);
      } else if (values.characterSheetType === 'url') {
        finalSheetUrl = values.characterSheetUrl;
      }

      const result = await updateUser(user.uid, {
        avatarUrl: finalAvatarUrl,
        characterSheetUrl: finalSheetUrl,
      }, false);
      if (result.error) throw new Error(result.error);
      toast({ title: '成功', description: '您的個人資料已更新！' });
      onProfileChanged();
      onOpenChange(false);
    } catch (error: any) {
      toast({ variant: 'destructive', title: '更新失敗', description: error.message });
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>編輯個人資料</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            <FormField
              control={form.control}
              name="avatarType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>大頭貼來源</FormLabel>
                  <Tabs
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value);
                      form.setValue('avatarUrl', '');
                      form.setValue('avatarFile', undefined);
                    }}
                    className="w-full"
                  >
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="url">圖片網址</TabsTrigger>
                      <TabsTrigger value="upload">上傳檔案</TabsTrigger>
                    </TabsList>
                    <TabsContent value="url">
                      <FormField
                        control={form.control}
                        name="avatarUrl"
                        render={({ field }) => (
                          <FormItem>
                            <FormControl>
                              <Input placeholder="https://images.plurk.com/..." {...field} />
                            </FormControl>
                             <FormDescription>
                                網址必須以 https://images.plurk.com/ 開頭才能正確顯示。
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </TabsContent>
                    <TabsContent value="upload">
                      <FormField
                        control={form.control}
                        name="avatarFile"
                        render={({ field: { onChange, value, ...rest } }) => (
                          <FormItem>
                            <FormControl>
                              <Input
                                type="file"
                                accept="image/*"
                                onChange={(e) => onChange(e.target.files?.[0])}
                                {...rest}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </TabsContent>
                  </Tabs>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="characterSheetType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>角色卡來源</FormLabel>
                  <Tabs
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value);
                      form.setValue('characterSheetUrl', '');
                      form.setValue('characterSheetFile', undefined);
                    }}
                    className="w-full"
                  >
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="url">圖片網址</TabsTrigger>
                      <TabsTrigger value="upload">上傳檔案</TabsTrigger>
                    </TabsList>
                    <TabsContent value="url" className="mt-2">
                      <FormField
                        control={form.control}
                        name="characterSheetUrl"
                        render={({ field }) => (
                          <FormItem>
                            <FormControl>
                              <Input placeholder="https://images.plurk.com/..." {...field} />
                            </FormControl>
                             <FormDescription>
                                網址必須以 https://images.plurk.com/ 開頭才能正確顯示。
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </TabsContent>
                    <TabsContent value="upload" className="mt-2">
                      <FormField
                        control={form.control}
                        name="characterSheetFile"
                        render={({ field: { onChange, value, ...rest } }) => (
                          <FormItem>
                            <FormControl>
                              <Input
                                type="file"
                                accept="image/*"
                                onChange={(e) => onChange(e.target.files?.[0])}
                                {...rest}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </TabsContent>
                  </Tabs>
                </FormItem>
              )}
            />

            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  取消
                </Button>
              </DialogClose>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting ? '儲存中...' : '儲存變更'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
