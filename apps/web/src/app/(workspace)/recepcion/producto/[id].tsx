import { useLocalSearchParams } from 'expo-router';
import { Reception } from '../../../../components/catalog/Reception';
export default function ReceptionProduct() {
  const {id}=useLocalSearchParams<{id:string}>();
  return <Reception key={id} productId={id}/>;
}
