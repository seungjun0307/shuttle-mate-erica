import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { isCookieSessionValid } from "@/lib/api/accountSession";
import { SHUTTLE_AUTH_COOKIE } from "@/lib/api/sessionAuth";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  const token = cookies().get(SHUTTLE_AUTH_COOKIE)?.value;
  if (await isCookieSessionValid(token)) {
    redirect("/");
  }
  return <ForgotPasswordForm />;
}
