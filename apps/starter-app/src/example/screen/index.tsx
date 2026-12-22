import { useState, type FormEvent, type ReactElement } from "react";
import { checkPlant, largestPot, type Plant, type PlantProblem } from "../plants";

const SENTENCE: Record<PlantProblem["code"], string> = {
  required: "Please fill this in.",
  "not-a-number": "Use digits only, for example 12.",
  "too-small": "This pot is too small.",
};

/**
 * A screen to add plants and list them. Pass in: nothing. The plants live in the screen and are gone when it unmounts.
 * Labels of the two text fields: "Name" and "Pot size (cm)". One button, role button, named "Add plant"; it submits the form.
 * Clicking "Add plant" checks both fields with checkPlant of the plants module.
 *   Ok: the plant is added at the end of the list, both fields are emptied, no alert is left.
 *   Not ok: the list and the fields stay as they were; the old alerts are replaced by one alert for each problem, in problem order.
 * An alert has role="alert", data-code (the problem's code), data-field (the problem's field) and a sentence for people inside.
 * data-testid="plant-list" holds one data-testid="plant-item" for each plant, in the order added. A plant-item has
 * data-name (the name) and data-pot-cm (the pot size as digits). With no plants, plant-empty is shown and plant-list is not rendered; with plants, the other way round.
 * The shown text of each plant-item holds the name and the pot size, as digits, of that plant only.
 * data-testid="largest-plant" is shown only with at least one plant; its data-name is the name of largestPot of the plants module.
 * The shown text of largest-plant holds that plant's name.
 * Every sentence, the text inside alerts and plant-empty, and the words around those values are for people and may be worded freely.
 */
export function PlantScreen(): ReactElement {
  const [plants, setPlants] = useState<readonly Plant[]>([]);
  const [name, setName] = useState("");
  const [potCm, setPotCm] = useState("");
  const [problems, setProblems] = useState<readonly PlantProblem[]>([]);
  const largest = largestPot(plants);

  function add(event: FormEvent) {
    event.preventDefault();
    const result = checkPlant(name, potCm);
    setProblems(result.ok ? [] : result.problems);
    if (!result.ok) return;
    setPlants([...plants, result.plant]);
    setName("");
    setPotCm("");
  }

  return (
    <div>
      <form onSubmit={add}>
        <label htmlFor="plant-name">Name</label>
        <input id="plant-name" value={name} onChange={(e) => setName(e.target.value)} />
        <label htmlFor="plant-pot">Pot size (cm)</label>
        <input id="plant-pot" value={potCm} onChange={(e) => setPotCm(e.target.value)} />
        <button type="submit">Add plant</button>
      </form>
      {problems.map((p) => (
        <p key={p.field} role="alert" data-code={p.code} data-field={p.field}>{SENTENCE[p.code]}</p>
      ))}
      {largest && <p data-testid="largest-plant" data-name={largest.name}>Biggest pot: {largest.name}</p>}
      {plants.length === 0 ? <p data-testid="plant-empty">No plants yet.</p> : (
        <ul data-testid="plant-list">
          {plants.map((p, i) => (
            <li key={i} data-testid="plant-item" data-name={p.name} data-pot-cm={p.potCm}>{p.name}, {p.potCm} cm</li>
          ))}
        </ul>
      )}
    </div>
  );
}
