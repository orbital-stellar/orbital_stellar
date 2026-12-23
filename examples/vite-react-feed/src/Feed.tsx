import { useStellarActivity, useStellarPayment } from "@orbital-stellar/pulse-notify";

export function Feed({ serverUrl, address }: { serverUrl: string; address: string }) {
  const payment = useStellarPayment(serverUrl, address);
  const activity = useStellarActivity(serverUrl, address);
  const last = payment.event;

  return (
    <section>
      <p role="status">{activity.error ?? (activity.connected ? "Connected" : "Connecting…")}</p>
      <h2>Latest payment</h2>
      <p>{last ? `${last.amount} ${last.asset} from ${last.from} to ${last.to}` : "None yet"}</p>
      <h2>Latest activity</h2>
      <p>{activity.event?.type ?? "None yet"}</p>
    </section>
  );
}
