import { Fragment, useSyncExternalStore } from "react";
import { logoOf } from "../../../src/shared/logos";
import { useTheme } from "../hooks/useTheme";
import { logoDrawings, subscribeLogos } from "./logoDrawings";
import { logoAddress, logoForm } from "./logoPicture";

/** The addresses that were made: each logo is encoded once in each form, and then the same text for every box and row. */
const made = new Map<string, string>();

/** The address of a technology's logo: null when it has none, undefined while the drawings are on their way. */
export function useLogo(technology: string, onFill = false): string | null | undefined {
  const logo = logoOf(technology);
  const theme = useTheme();
  // Only a page that shows a logo loads them.
  const drawings = useSyncExternalStore(logo ? subscribeLogos : nobody, logoDrawings);
  if (!logo) return null;
  const drawing = drawings && Object.hasOwn(drawings, logo.id) ? drawings[logo.id] : undefined;
  if (!drawing) return undefined;
  const form = logoForm(logo.needs, theme, onFill);
  const key = `${logo.id} ${form.tone} ${form.tile}`;
  let address = made.get(key);
  if (!address) made.set(key, (address = logoAddress(drawing, form)));
  return address;
}
const nobody = () => () => {};

/**
 * The logo of a technology, to stand before its name and never without it: a screen reader hears the name only. Nothing at all for a technology that has
 * no logo. `onFill`: it stands on a colour that a person set or that an overlay gives.
 */
export function TechLogo({ technology, onFill = false }: { technology: string; onFill?: boolean }) {
  const address = useLogo(technology, onFill);
  if (address === null) return null;
  if (!address) return <span className="tech-logo" />;
  return <img className="tech-logo" src={address} alt="" draggable={false} />;
}

/** A technology with its logo. The logo and the first word stay on one line. */
export function TechName({ name, onFill }: { name: string; onFill?: boolean }) {
  if (!logoOf(name)) return <>{name}</>;
  const [first = ""] = /^\S*/.exec(name) ?? [];
  return (
    <>
      <span className="tech-first">
        <TechLogo technology={name} onFill={onFill} />
        {first}
      </span>
      {name.slice(first.length)}
    </>
  );
}

/** The same in a tag, whose colour is one of its own: there each logo has a tile. */
export const TechTag = ({ name }: { name: string }) => (
  <span>
    <TechName name={name} onFill />
  </span>
);

/** Technologies in one line of text, each with its logo and a comma between two. */
export const Technologies = ({ names, onFill }: { names: readonly string[]; onFill?: boolean }) =>
  names.map((name, i) => (
    <Fragment key={i}>
      {i > 0 && ", "}
      <TechName name={name} onFill={onFill} />
    </Fragment>
  ));
