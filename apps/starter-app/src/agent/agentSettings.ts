// The app's agent, in one place. The agent is a Procedure in the app's AppResource vault; the app runs it by NAME.
export const AGENT = {
  // SET: the address of the app's AppResource vault, as the first publish printed it (`https://<host>/vault`).
  // While it is empty the Agent section says so and runs nothing.
  appVault: "",
  // SET: the agent's name: the tag on its Procedure in that vault (for example "Agent.MyApp").
  name: "",
  // The words on the button.
  buttonLabel: "Ask the agent",
} as const;
