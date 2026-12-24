import Footer from "@/components/Footer";
import Nav from "@/components/Nav";
import styles from "@/components/rent/rent.module.css";

export default function RentLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className={styles.hidePrint}>
        <Nav />
      </div>
      <main className={styles.page}>{children}</main>
      <div className={styles.hidePrint}>
        <Footer />
      </div>
    </>
  );
}
