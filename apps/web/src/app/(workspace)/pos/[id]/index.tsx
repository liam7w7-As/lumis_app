import { useLocalSearchParams } from 'expo-router';
import { DocumentDetail } from '../../../../components/DocumentDetail';
export default function Sale(){const {id,tab}=useLocalSearchParams<{id:string;tab?:string}>();return <DocumentDetail key={id+tab} kind="sale" id={Number(id)} initialDelivery={tab==='delivery'}/>;}
