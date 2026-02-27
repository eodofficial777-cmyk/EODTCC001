'use client';

import Link from 'next/link';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import Logo from '@/components/logo';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { useAuth, useFirestore, useDoc, useMemoFirebase, useStorage } from '@/firebase';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { useToast } from '@/hooks/use-toast';
import { useRouter } from 'next/navigation';
import { RACES, FACTIONS } from '@/lib/game-data';
import type { RegistrationStatus } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import imageCompression from 'browser-image-compression';
import { registerCharacter } from '@/app/actions/register-character';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const urlSchema = z.string().url('請輸入有效的網址');
const fileSchema = z.custom<File>((val) => val instanceof File, '請選擇一個檔案').optional();

const registerSchema = z.object({
  account: z.string().min(1, '登入帳號為必填'),
  characterName: z.string().min(1, '角色名稱為必填'),
  password: z.string().min(6, '密碼至少需要 6 個字元'),
  faction: z.string({ required_error: '請選擇一個陣營' }),
  race: z.string({ required_error: '請選擇一個種族' }),
  plurkAccount: z
    .string()
    .url('請輸入有效的網址')
    .startsWith('https://www.plurk.com/', '噗浪帳號必須是噗浪的個人頁面網址 (開頭為 https://www.plurk.com/)'),
  
  avatarType: z.enum(['url', 'upload']),
  avatarUrl: z.string().optional(),
  avatarFile: fileSchema,

  characterSheetType: z.enum(['url', 'upload']),
  characterSheetUrl: z.string().optional(),
  characterSheetFile: fileSchema,
}).superRefine((data, ctx) => {
    // Avatar validation
    if (data.avatarType === 'url') {
        if (!data.avatarUrl || !urlSchema.safeParse(data.avatarUrl).success || data.avatarUrl === 'https://images.plurk.com/') {
             ctx.addIssue({ code: 'custom', message: '請輸入有效的大頭貼網址', path: ['avatarUrl'] });
        }
    } else { // avatarType === 'upload'
        if (!data.avatarFile) {
            ctx.addIssue({ code: 'custom', message: '請選擇一個大頭貼檔案', path: ['avatarFile'] });
        } else if (data.avatarFile.size > MAX_FILE_SIZE) {
            ctx.addIssue({ code: 'custom', message: `檔案大小不能超過 5MB`, path: ['avatarFile'] });
        }
    }

    // Character Sheet validation
    if (data.characterSheetType === 'url') {
        if (!data.characterSheetUrl || !urlSchema.safeParse(data.characterSheetUrl).success || data.characterSheetUrl === 'https://images.plurk.com/') {
            ctx.addIssue({ code: 'custom', message: '請輸入有效的角色卡網址', path: ['characterSheetUrl'] });
        }
    } else { // characterSheetType === 'upload'
        if (!data.characterSheetFile) {
            ctx.addIssue({ code: 'custom', message: '請選擇一個角色卡檔案', path: ['characterSheetFile'] });
        } else if (data.characterSheetFile.size > MAX_FILE_SIZE) {
            ctx.addIssue({ code: 'custom', message: `檔案大小不能超過 5MB`, path: ['characterSheetFile'] });
        }
    }
});

const loginSchema = z.object({
  account: z.string().min(1, '帳號為必填'),
  password: z.string().min(1, '密碼為必填'),
});

export default function AuthPage() {
  const auth = useAuth();
  const firestore = useFirestore();
  const storage = useStorage();
  const { toast } = useToast();
  const router = useRouter();

  const registrationStatusRef = useMemoFirebase(() => doc(firestore, 'globals', 'registration'), [firestore]);
  const { data: registrationStatus, isLoading: isRegistrationLoading } = useDoc<RegistrationStatus>(registrationStatusRef);
  const isRegistrationOpen = registrationStatus?.isOpen ?? true; // Default to open if not set

  const registerForm = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      account: '',
      characterName: '',
      password: '',
      plurkAccount: 'https://www.plurk.com/',
      avatarType: 'url',
      avatarUrl: 'https://images.plurk.com/',
      characterSheetType: 'url',
      characterSheetUrl: 'https://images.plurk.com/',
      avatarFile: undefined,
      characterSheetFile: undefined,
    },
  });

  const loginForm = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      account: '',
      password: '',
    },
  });

  const onRegisterSubmit = async (values: z.infer<typeof registerSchema>) => {
    if (!auth || !storage) {
      toast({ variant: 'destructive', title: '錯誤', description: 'Firebase 服務未正確初始化。' });
      return;
    }

    try {
      // Step 1: Create the auth user on the client to get the UID first.
      const email = `${values.account}@eodtcc.com`;
      const userCredential = await createUserWithEmailAndPassword(auth, email, values.password);
      const user = userCredential.user;
      const uid = user.uid;

      // Step 2: Upload files to storage, now with authentication and a UID.
      let finalAvatarUrl = values.avatarType === 'url' ? values.avatarUrl : '';
      let finalSheetUrl = values.characterSheetType === 'url' ? values.characterSheetUrl : '';
      
      const compressImage = async (file: File) => {
        try {
          const options = { maxSizeMB: 1, maxWidthOrHeight: 1920, useWebWorker: true };
          return await imageCompression(file, options);
        } catch (error) {
          console.warn('Image compression failed, using original file.', error);
          return file;
        }
      };

      if (values.avatarType === 'upload' && values.avatarFile) {
        const compressedFile = await compressImage(values.avatarFile);
        const avatarRef = ref(storage, `users/${uid}/avatar`);
        await uploadBytes(avatarRef, compressedFile);
        finalAvatarUrl = await getDownloadURL(avatarRef);
      }

      if (values.characterSheetType === 'upload' && values.characterSheetFile) {
        const compressedFile = await compressImage(values.characterSheetFile);
        const sheetRef = ref(storage, `users/${uid}/character_sheet`);
        await uploadBytes(sheetRef, compressedFile);
        finalSheetUrl = await getDownloadURL(sheetRef);
      }
      
      // Step 3: Call the server action to create the Firestore document.
      const payload = {
          uid: uid,
          characterName: values.characterName,
          faction: values.faction,
          race: values.race,
          plurkAccount: values.plurkAccount,
          avatarUrl: finalAvatarUrl,
          characterSheetUrl: finalSheetUrl,
      };

      const result = await registerCharacter(payload);
      if (result.error) {
        // This is a critical error, the user has an auth account but no DB entry.
        // A robust solution might involve trying to delete the auth user here.
        throw new Error(`建立角色資料失敗： ${result.error}`);
      }

      toast({
        title: '註冊成功',
        description: '您的帳戶已建立，正在等待管理員審核。',
      });
      registerForm.reset();

    } catch (error: any) {
      console.error('註冊失敗:', error);
      let description = '發生未知錯誤，請稍後再試。';
      if (error.code === 'auth/email-already-in-use') {
         description = '此登入帳號已被使用，請更換一個新的帳號。';
      } else if (error.code === 'auth/weak-password') {
         description = '密碼強度不足，請設定更長的密碼。';
      } else {
         description = error.message;
      }
      toast({
        variant: 'destructive',
        title: '註冊失敗',
        description,
      });
    }
  };

  const onLoginSubmit = async (values: z.infer<typeof loginSchema>) => {
    const email = `${values.account}@eodtcc.com`;
    try {
      const userCredential = await signInWithEmailAndPassword(auth, email, values.password);
      const uid = userCredential.user.uid;

      // 檢查帳號是否已啟用
      const userDocRef = doc(firestore, 'users', uid);
      const userDocSnap = await getDoc(userDocRef);

      if (userDocSnap.exists()) {
        const userData = userDocSnap.data();
        // 如果未啟用且非管理員，則登出並報錯
        if (!userData.approved && !userData.isAdmin) {
          await signOut(auth);
          toast({
            variant: 'destructive',
            title: '登入失敗',
            description: '您的帳號尚未通過管理員審核，請耐心等候。',
          });
          return;
        }
      }

      toast({
        title: '登入成功',
        description: '正在將您導向儀表板...',
      });
      router.push('/dashboard');
    } catch (error: any) {
      console.error('登入失敗:', error);
      let description = '請檢查您的帳號或密碼。';
      if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-credential' || error.code === 'auth/wrong-password') {
         description = '帳號或密碼錯誤。';
      } else if (error.code === 'auth/user-disabled') {
         description = '此帳戶已被停用。';
      }
      toast({
        variant: 'destructive',
        title: '登入失敗',
        description,
      });
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="mx-auto w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mb-4 flex justify-center">
            <Logo />
          </div>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="login">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="login">登入</TabsTrigger>
              <TabsTrigger value="register" disabled={!isRegistrationOpen || isRegistrationLoading}>註冊</TabsTrigger>
            </TabsList>
            <TabsContent value="login">
              <CardHeader className="p-2 pt-4 text-center">
                <CardTitle className="text-2xl font-headline">登入</CardTitle>
                <CardDescription>
                  輸入您的帳號以存取角色資訊
                </CardDescription>
              </CardHeader>
              <Form {...loginForm}>
                <form
                  onSubmit={loginForm.handleSubmit(onLoginSubmit)}
                  className="grid gap-4 p-2"
                >
                  <FormField
                    control={loginForm.control}
                    name="account"
                    render={({ field }) => (
                      <FormItem className="grid gap-2">
                        <FormLabel>帳號</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="您的登入帳號"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={loginForm.control}
                    name="password"
                    render={({ field }) => (
                      <FormItem className="grid gap-2">
                         <div className="flex items-center">
                            <FormLabel>密碼</FormLabel>
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button
                                  variant="link"
                                  className="ml-auto inline-block text-sm underline p-0 h-auto"
                                >
                                  忘記密碼？
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>重設密碼</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    請私噗官方需要更換的新密碼。
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogAction>了解</AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </div>
                        <FormControl>
                          <Input type="password" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <Button type="submit" className="w-full" disabled={loginForm.formState.isSubmitting}>
                    {loginForm.formState.isSubmitting ? '登入中...' : '登入'}
                  </Button>
                  <div className="mt-2 text-center text-xs text-muted-foreground">
                    帳戶需要經過管理員批准後才能啟用登入。
                  </div>
                </form>
              </Form>
            </TabsContent>
            <TabsContent value="register">
              {isRegistrationLoading ? (
                  <div className="p-2 pt-4 space-y-4">
                      <Skeleton className="h-8 w-1/2 mx-auto" />
                      <Skeleton className="h-4 w-3/4 mx-auto" />
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-10 w-full" />
                  </div>
              ) : !isRegistrationOpen ? (
                <div className="text-center p-8">
                  <h3 className="text-lg font-semibold">註冊暫未開放</h3>
                  <p className="text-muted-foreground mt-2 text-sm">敬請期待下次報名，感謝您的關注！</p>
                </div>
              ) : (
              <>
              <CardHeader className="p-2 pt-4 text-center">
                <CardTitle className="text-2xl font-headline">註冊</CardTitle>
                <CardDescription>建立您的新角色帳戶</CardDescription>
              </CardHeader>
              <Form {...registerForm}>
                <form
                  onSubmit={registerForm.handleSubmit(onRegisterSubmit)}
                  className="grid gap-4 p-2"
                >
                  <FormField
                    control={registerForm.control}
                    name="account"
                    render={({ field }) => (
                      <FormItem className="grid gap-2">
                        <FormLabel>登入帳號</FormLabel>
                        <FormControl>
                           <Input placeholder="帳號" {...field} />
                        </FormControl>
                        <FormDescription>
                          請使用英文大小寫與數字組合。
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={registerForm.control}
                    name="characterName"
                    render={({ field }) => (
                      <FormItem className="grid gap-2">
                        <FormLabel>角色名稱</FormLabel>
                        <FormControl>
                          <Input placeholder="您的角色名稱" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={registerForm.control}
                    name="password"
                    render={({ field }) => (
                      <FormItem className="grid gap-2">
                        <FormLabel>自定義密碼</FormLabel>
                        <FormControl>
                          <Input type="password" {...field} />
                        </FormControl>
                         <FormDescription>
                          請使用英文大小寫與數字組合，至少6碼以上。
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={registerForm.control}
                      name="faction"
                      render={({ field }) => (
                        <FormItem className="grid gap-2">
                          <FormLabel>陣營</FormLabel>
                           <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="選擇陣營" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {Object.values(FACTIONS).filter(f => f.id !== 'common').map((faction) => (
                                <SelectItem key={faction.id} value={faction.id}>{faction.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={registerForm.control}
                      name="race"
                      render={({ field }) => (
                        <FormItem className="grid gap-2">
                          <FormLabel>種族</FormLabel>
                           <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="選擇種族" />
                              </SelectTrigger>
                            </FormControl>
                             <SelectContent>
                              {Object.values(RACES).map((race) => (
                                <SelectItem key={race.id} value={race.id}>{race.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormField
                    control={registerForm.control}
                    name="plurkAccount"
                    render={({ field }) => (
                      <FormItem className="grid gap-2">
                        <FormLabel>噗浪帳號</FormLabel>
                        <FormControl>
                          <Input placeholder="https://www.plurk.com/您的ID" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  
                  <FormField
                    control={registerForm.control}
                    name="avatarType"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>大頭貼</FormLabel>
                        <Tabs value={field.value} onValueChange={field.onChange} className="w-full">
                          <TabsList className="grid w-full grid-cols-2">
                            <TabsTrigger value="url">圖片網址</TabsTrigger>
                            <TabsTrigger value="upload">上傳檔案</TabsTrigger>
                          </TabsList>
                          <TabsContent value="url" className="mt-2">
                             <FormField
                                control={registerForm.control}
                                name="avatarUrl"
                                render={({ field }) => (
                                  <FormItem><FormControl><Input placeholder="https://images.plurk.com/..." {...field} value={field.value ?? ''} /></FormControl><FormMessage /></FormItem>
                                )}/>
                          </TabsContent>
                          <TabsContent value="upload" className="mt-2">
                             <FormField
                                control={registerForm.control}
                                name="avatarFile"
                                render={({ field: { onChange, value, ...rest } }) => (
                                  <FormItem><FormControl><Input type="file" accept="image/*" onChange={(e) => onChange(e.target.files?.[0])} {...rest} /></FormControl><FormMessage /></FormItem>
                                )} />
                          </TabsContent>
                        </Tabs>
                         <FormDescription>
                            建議使用正方形或官方提供之大頭貼框。上傳大小限制為5MB。
                        </FormDescription>
                      </FormItem>
                    )}
                  />

                   <FormField
                    control={registerForm.control}
                    name="characterSheetType"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>角色卡</FormLabel>
                        <Tabs value={field.value} onValueChange={field.onChange} className="w-full">
                          <TabsList className="grid w-full grid-cols-2">
                            <TabsTrigger value="url">圖片網址</TabsTrigger>
                            <TabsTrigger value="upload">上傳檔案</TabsTrigger>
                          </TabsList>
                           <TabsContent value="url" className="mt-2">
                             <FormField
                                control={registerForm.control}
                                name="characterSheetUrl"
                                render={({ field }) => (
                                  <FormItem><FormControl><Input placeholder="https://images.plurk.com/..." {...field} value={field.value ?? ''} /></FormControl><FormMessage /></FormItem>
                                )}/>
                          </TabsContent>
                           <TabsContent value="upload" className="mt-2">
                             <FormField
                                control={registerForm.control}
                                name="characterSheetFile"
                                render={({ field: { onChange, value, ...rest } }) => (
                                  <FormItem><FormControl><Input type="file" accept="image/*" onChange={(e) => onChange(e.target.files?.[0])} {...rest} /></FormControl><FormMessage /></FormItem>
                                )} />
                          </TabsContent>
                        </Tabs>
                        <FormDescription>
                            上傳大小限制為5MB。
                        </FormDescription>
                      </FormItem>
                    )}
                  />


                  <Button type="submit" className="w-full" disabled={registerForm.formState.isSubmitting}>
                    {registerForm.formState.isSubmitting ? '建立中...' : '建立帳戶'}
                  </Button>
                  <div className="mt-2 text-center text-xs text-muted-foreground">
                    帳戶需要經過管理員批准後才能啟用登入。
                  </div>
                </form>
              </Form>
              </>
            )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
