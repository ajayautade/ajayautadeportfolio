/** How I work. The home page shows the first three, About shows all of them. */
export const principles = [
  {
    title: "Automate the second time",
    text: "If I do something by hand twice, the third time it becomes a script or a pipeline step. Manual steps are where mistakes hide.",
  },
  {
    title: "Reliability is designed in",
    text: "Health checks, rollbacks and backups go in at the start. Adding them after the first outage costs more.",
  },
  {
    title: "Least privilege by default",
    text: "Short-lived credentials, narrow IAM roles, and image scanning in the pipeline. Security is part of the build, not a review at the end.",
  },
  {
    title: "Scale when the numbers say so",
    text: "Autoscaling and bigger machines follow measurements. I start small and let metrics justify the next step.",
  },
  {
    title: "Cost is an engineering concern",
    text: "Every resource should have an owner and a reason. Idle clusters get destroyed; lifecycle rules clean up what nobody reads.",
  },
  {
    title: "Write it down",
    text: "A setup only one person understands is a risk. I leave diagrams, READMEs and a troubleshooting log behind.",
  },
] as const;
