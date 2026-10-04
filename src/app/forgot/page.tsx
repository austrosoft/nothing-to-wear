import Link from "next/link";
import { PageHeader, Screen } from "@/components/PageHeader";

export const metadata = {
  title: "Forgot password · Nothing to Wear",
};

/**
 * Where "Forgot password?" goes, and it is a sentence, not a form.
 *
 * Resets are links the owner makes from /admin (reset-01). Email was
 * deliberately not built: Railway blocks SMTP below Pro, and for ~5 resets a
 * year a person who can send a link beats a mail provider to configure. A
 * form here would collect an address and then do nothing with it — the
 * button that silently does nothing is the failure this app keeps naming.
 */
export default function ForgotPage() {
  return (
    <>
      <PageHeader title="Forgot password" back={{ href: "/login" }} />
      <Screen>
        <div className="card mt-4 flex flex-col items-center gap-3 px-6 py-12 text-center">
          <p className="text-[15px] font-medium">Ask for a reset link.</p>
          <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
            Ask the person who invited you for a reset link. It works once, for an hour.
          </p>
          <Link href="/login" className="btn-ghost mt-1">
            Back to sign in
          </Link>
        </div>
      </Screen>
    </>
  );
}
