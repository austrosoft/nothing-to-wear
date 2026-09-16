/**
 * A primary action that rides just above the tab bar as you scroll, so "save"
 * is never something you have to hunt for at the bottom of a long form.
 *
 * Sticky rather than fixed: it sits in the flow of the page, so it can never
 * overlap what comes after it, and `Screen` has already reserved the space
 * below for the tabs and the home indicator. The bleed and the fade are what
 * stop the form showing through the button while it floats.
 */
export default function StickyAction({ children }: { children: React.ReactNode }) {
  return (
    <div
      /*
       * Two offsets, because the bottom of the screen is a different place
       * while typing.
       *
       * Resting: clear the tab bar and the home indicator.
       *
       * Typing: the tab bar has hidden itself, so reserving its height wastes
       * 90px; the keyboard is up, so this has to rise by --kb; and the Done bar
       * is already sitting at exactly --kb, so it has to clear that too. Left
       * at just --kb, Save lands on top of Done — the same bug wearing a
       * different hat, which is precisely what this offset got wrong before:
       * it moved for the tab bar and not for the keyboard, leaving Save 264px
       * below the keyboard line and unreachable right after naming a garment.
       *
       * --done-h is shared rather than duplicated here, so the two bars cannot
       * drift apart.
       */
      className="sticky z-20 -mx-4 bg-canvas px-4 pb-2 pt-2
                 bottom-[calc(var(--tabs-h)+env(safe-area-inset-bottom))]
                 [html.typing_&]:bottom-[calc(var(--kb,0px)+var(--done-h)+0.5rem)]"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-full h-6 bg-gradient-to-t from-canvas to-transparent"
      />
      {children}
      {/*
        Clearance under the pinned button.

        It is `sticky`, so while the form is taller than the screen it floats
        over whatever happens to be behind it — and on the Add screen that was
        the NAME field, the one thing the app has just asked the user to check
        before saving. This keeps a button's height of empty space below the
        last field so nothing useful can end up permanently underneath it.
      */}
      <span aria-hidden className="block h-2" />
    </div>
  );
}
