import CustomerMenu from "../../../components/customer-menu";
import "../../customer.css";

export default async function TablePage({ params }) {
  const { id } = await params;
  return <CustomerMenu key={id} table={id} />;
}
